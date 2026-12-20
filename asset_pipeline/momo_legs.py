"""Edit Momo's bind mesh and retarget the two walkthrough clips at export time."""
import numpy as np


def accessor(doc, binary, index):
    a = doc['accessors'][index]
    view = doc['bufferViews'][a['bufferView']]
    dtype = np.dtype({5121: 'u1', 5123: '<u2', 5126: '<f4'}[a['componentType']])
    width = {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]
    return np.ndarray((a['count'], width), dtype, buffer=binary,
                      offset=view.get('byteOffset', 0)+a.get('byteOffset', 0),
                      strides=(view.get('byteStride', width*dtype.itemsize), dtype.itemsize))


def long_legs(doc, binary, target_height=1.60):
    nodes = doc['nodes']
    parents = {child: i for i, node in enumerate(nodes) for child in node.get('children', [])}
    skin = doc['skins'][0]
    joint_ids = skin['joints']
    bind = np.linalg.inv(accessor(doc, binary, skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1))
    by_node = dict(zip(joint_ids, bind))
    by_name = {nodes[i]['name']: i for i in joint_ids}
    zones = {}
    for side in ('L', 'R'):
        hip, ankle = (by_name[f'{part}_{side}'] for part in ('Hip', 'Ankle'))
        stack = [hip]
        while stack:
            i = stack.pop()
            zones[i] = (by_node[ankle][1,3], by_node[hip][1,3])
            stack.extend(nodes[i].get('children', []))

    # Only the leg vertices interpolate between stationary paws and a raised
    # pelvis. The tail, paws, tool belt and hood retain their original dimensions.
    primitives = {}
    for node in nodes:
        if 'mesh' in node:
            for p in doc['meshes'][node['mesh']]['primitives']:
                attrs = p['attributes']
                primitives[attrs['POSITION']] = (attrs, doc['skins'][node['skin']]['joints'])
    bottom = min(doc['accessors'][i]['min'][1] for i in primitives)
    top = max(doc['accessors'][i]['max'][1] for i in primitives)
    extra = target_height - (top-bottom)
    for index, (attrs, joints) in primitives.items():
        vertex = accessor(doc, binary, index)
        ids = np.asarray(joints)[accessor(doc, binary, attrs['JOINTS_0'])]
        weights = accessor(doc, binary, attrs['WEIGHTS_0'])
        lift = np.ones(ids.shape)
        gradient = np.zeros(ids.shape)
        for i, (low, high) in zones.items():
            rows, cols = np.nonzero(ids == i)
            y = vertex[rows,1]
            lift[rows,cols] = np.clip((y-low)/(high-low), 0, 1)
            gradient[rows,cols] = ((y>low)&(y<high))/(high-low)
        vertex[:,1] += extra*(weights*lift).sum(axis=1) - bottom
        normal = accessor(doc, binary, attrs['NORMAL'])
        normal[:,1] /= 1+extra*(weights*gradient).sum(axis=1)
        normal[:] /= np.maximum(np.linalg.norm(normal,axis=1,keepdims=True), 1e-8)
        doc['accessors'][index].update(min=vertex.min(axis=0).tolist(), max=vertex.max(axis=0).tolist())

    shifts = {}
    for i, joint in by_node.items():
        name = nodes[i]['name']
        amount = 0 if name == 'Root' or name.startswith('ik_') else 1
        if i in zones:
            low, high = zones[i]
            amount = np.clip((joint[1,3]-low)/(high-low), 0, 1)
        shifts[i] = float(amount*extra-bottom)
    # Non-body joints belong to the cloak and rise with its parent. Each skin
    # retains its own inverse binds, including joints shared with the body.
    for s in doc['skins']:
        inverse = accessor(doc, binary, s['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
        delta_y = np.array([shifts.get(i,extra-bottom) for i in s['joints']])
        inverse[:,:3,3] -= inverse[:,:3,1]*delta_y[:,None]
    offsets = {}
    for i in joint_ids:
        parent = parents[i]
        dy = shifts[i]-shifts.get(parent,0)
        if abs(dy)<1e-7:
            continue
        parent_basis = by_node[parent][:3,:3] if parent in by_node else np.eye(3)
        offset = np.linalg.solve(parent_basis, [0,dy,0])
        offsets[i] = offset
        nodes[i]['translation'] = (np.array(nodes[i].get('translation',[0,0,0]))+offset).tolist()
    for clip in doc['animations']:
        for channel in clip['channels']:
            target = channel['target']
            i = target['node']
            track = accessor(doc,binary,clip['samplers'][channel['sampler']]['output'])
            if target['path']=='translation' and i in offsets:
                track[:] += offsets[i]
            if target['path']=='rotation' and nodes[i]['name'] in ('Hip_L','Hip_R','Knee_L','Knee_R'):
                # A full kitten-sized joint swing would fling the extended paw
                # through the ground. Keep the original timing and bend direction.
                rest = np.array(nodes[i].get('rotation',[0,0,0,1]))
                signed = np.where(track@rest>=0, 1., -1.)
                track[:] = .32*track + .68*signed[:,None]*rest
                track[:] /= np.linalg.norm(track,axis=1,keepdims=True)


def grounded_root_track(doc, binary, clip):
    """Sample the edited skin at its original keys and plant the lower paw."""
    nodes = doc['nodes']
    parents = {c: i for i, n in enumerate(nodes) for c in n.get('children', [])}
    root = next(i for i,n in enumerate(nodes) if n.get('name') == 'Root')
    timeline = max((s['input'] for s in clip['samplers']), key=lambda a: doc['accessors'][a]['count'])
    frames = doc['accessors'][timeline]['count']
    tracks = {(c['target']['node'],c['target']['path']): accessor(doc,binary,clip['samplers'][c['sampler']]['output'])
              for c in clip['channels']}

    def values(i, prop, default):
        return np.broadcast_to(tracks.get((i,prop), nodes[i].get(prop,default)), (frames,len(default)))

    world = {}
    def pose(i):
        if i in world:
            return world[i]
        m = np.broadcast_to(np.eye(4), (frames,4,4)).copy()
        quat = values(i,'rotation',[0,0,0,1])
        xyz = quat[:,None,:3]
        axes = np.broadcast_to(np.eye(3), (frames,3,3))
        rotated = axes+2*np.cross(xyz, np.cross(xyz,axes)+quat[:,None,3:4]*axes)
        m[:,:3,:3] = rotated.transpose(0,2,1)*values(i,'scale',[1,1,1])[:,None,:]
        m[:,:3,3] = values(i,'translation',[0,0,0])
        world[i] = pose(parents[i]) @ m if i in parents else m
        return world[i]

    skin = doc['skins'][0]
    inverse = accessor(doc,binary,skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
    floor = np.full(frames,np.inf)
    for p in doc['meshes'][0]['primitives']:
        attrs = p['attributes']
        position = accessor(doc,binary,attrs['POSITION'])
        paw = position[:,1] < .04
        if not paw.any():
            continue
        points = np.column_stack([position[paw],np.ones(paw.sum())])
        ids = accessor(doc,binary,attrs['JOINTS_0'])[paw]
        weights = accessor(doc,binary,attrs['WEIGHTS_0'])[paw]
        height = np.zeros((frames,len(points)))
        for j in np.unique(ids[weights>0]):
            rows,cols = np.nonzero((ids==j)&(weights>0))
            matrices = pose(skin['joints'][j]) @ inverse[j]
            height[:,rows] += (matrices[:,1,:] @ points[rows].T)*weights[rows,cols]
        floor = np.minimum(floor,height.min(axis=1))
    if not np.isfinite(floor).all():
        raise ValueError('无法测量长腿大喵的脚掌高度')
    position = values(root,'translation',[0,0,0]).astype(float,copy=True)
    position[:,1] -= floor
    return root,timeline,position.ravel().tolist()
