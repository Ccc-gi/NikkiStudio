"""Assemble the local walkthrough avatar, including the installed game's skeletal clips."""
import io
import json
import os
import struct
import tempfile
from pathlib import Path
from PIL import Image

from asset_pipeline.worker import ParserWorker

BASE = 'X6Game/Content/Assets/Buildin/Character/Main/damiao/'
MODEL = BASE + 'damiao_SkMesh'
BODY = BASE + 'Texture/T_damiao_D'
EYES = BASE + 'Texture/T_MM0001_eye_D03'
EYE_LIGHT = BASE + 'Texture/T_EyeSparkle_M'
EYE_FIBERS = BASE + 'Texture/T_X6Eye_Mask'
EYE_NORMAL = 'X6Game/Content/Assets/Buildin/MasterMaterials/Textures/Character/T_EyeIris_N'
OUTFIT = 'X6Game/Content/Assets/Buildin/NpcParts/Dress/MPD0151/'
CLOAK = OUTFIT + 'MPD0151_SkMesh'
CLOTH, FABRIC, PATCH = [OUTFIT + f'Texture/T_MPD0151_01_{layer}_01_D' for layer in ('01', '02', '03')]
CLIPS = {'idle': BASE + 'Animation/damiao_Idle_Anim',
         'walk': BASE + 'Animation/Locomotion/AnimationSequence/damiao_Locomotion_Walk_Anim'}


def animation_chunks(file):
    data = memoryview(file.read_bytes())
    offset = 0
    chunks = {}
    while offset + 32 <= len(data):
        name, _, stride, count = struct.unpack_from('<20s3i', data, offset)
        if not name.strip(b'\0'):
            break
        offset += 32
        end = offset + stride * count
        if stride < 0 or count < 0 or end > len(data):
            raise ValueError('大喵动作数据不完整')
        chunks[name.rstrip(b'\0').decode()] = (data[offset:end], stride, count)
        offset = end
    return chunks


def read_mesh(file):
    mesh = file.read_bytes()
    length, = struct.unpack_from('<I', mesh, 12)
    doc = json.loads(mesh[20:20 + length])
    return doc, bytearray(mesh[28 + length:][:doc['buffers'][0]['byteLength']])


def add_work_cloak(doc, directory, view, floats):
    cloak, data = read_mesh(directory / (CLOAK + '.glb'))
    base_view, base_accessor = len(doc['bufferViews']), len(doc['accessors'])
    for v in cloak['bufferViews']:
        start = v.get('byteOffset', 0)
        index = view(data[start:start + v['byteLength']])
        doc['bufferViews'][index].update({k: v[k] for k in ('byteStride', 'target') if k in v})
    doc['accessors'].extend({**a, 'bufferView': a['bufferView'] + base_view} for a in cloak['accessors'])

    # The work hood uses three UV layouts: cloth detail, a flat fabric palette,
    # and the embroidered hammer patch. Preserve the separate patch UV islands.
    primitive, = cloak['meshes'][0]['primitives']
    attrs = primitive['attributes']
    accessor = cloak['accessors'][attrs['TEXCOORD_1']]
    layout = cloak['bufferViews'][accessor['bufferView']]
    start = layout.get('byteOffset', 0) + accessor.get('byteOffset', 0)
    colors = []
    with Image.open(directory / (FABRIC + '.png')) as palette:
        for i in range(accessor['count']):
            u, v = struct.unpack_from('<2f', data, start+i*layout.get('byteStride', 8))
            rgb = palette.getpixel((min(palette.width-1, int(u*palette.width)),
                                    min(palette.height-1, int(v*palette.height))))
            for channel in rgb[:3]:
                value = channel / 255
                colors.append(value/12.92 if value <= .04045 else ((value+.055)/1.055)**2.4)
    primitives = []
    for name, path, uv in [('work-cloak', CLOTH, 'TEXCOORD_0'), ('hammer-patch', PATCH, 'TEXCOORD_2')]:
        tex = len(doc['textures'])
        doc['textures'].append({'source': len(doc['images'])})
        doc['images'].append({'mimeType': 'image/png', 'bufferView': view((directory / (path+'.png')).read_bytes())})
        material = {'name': name, 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': .88,
                                                            'baseColorTexture': {'index': tex}}}
        attributes = {k: attrs[k]+base_accessor for k in ('POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0')}
        attributes['TEXCOORD_0'] = attrs[uv]+base_accessor
        if path == CLOTH:
            attributes['COLOR_0'] = floats(colors, 'VEC3', 3)
        else:
            material.update(alphaMode='MASK', alphaCutoff=.45)
        primitives.append({'material': len(doc['materials']), 'indices': primitive['indices']+base_accessor,
                           'attributes': attributes})
        doc['materials'].append(material)
    # Attach garment-only joints under the original animated body bones. Keep the
    # garment's joint order and inverse bind matrices, including its hood and hem.
    shared = {doc['nodes'][i]['name']: i for i in doc['skins'][0]['joints']}
    joints = cloak['skins'][0]['joints']
    mapped = {}
    for i in joints:
        n = cloak['nodes'][i]
        if n['name'] in shared:
            mapped[i] = shared[n['name']]
        else:
            mapped[i] = len(doc['nodes'])
            doc['nodes'].append({k: v for k, v in n.items() if k != 'children'})
    for i in joints:
        for child in cloak['nodes'][i].get('children', []):
            if child in mapped and cloak['nodes'][child]['name'] not in shared:
                doc['nodes'][mapped[i]].setdefault('children', []).append(mapped[child])
    doc['scenes'][0]['nodes'].append(len(doc['nodes']))
    doc['nodes'].append({'name': 'MPD0151', 'mesh': len(doc['meshes']), 'skin': len(doc['skins'])})
    doc['meshes'].append({'primitives': primitives})
    doc['skins'].append({'joints': [mapped[i] for i in joints],
                         'inverseBindMatrices': cloak['skins'][0]['inverseBindMatrices']+base_accessor})


def assemble(directory, destination):
    doc, binary = read_mesh(directory / (MODEL + '.glb'))

    def view(data):
        binary.extend(b'\0' * (-len(binary) % 4))
        doc['bufferViews'].append({'buffer': 0, 'byteOffset': len(binary), 'byteLength': len(data)})
        binary.extend(data)
        return len(doc['bufferViews']) - 1

    def floats(values, kind, width, **fields):
        data = struct.pack(f'<{len(values)}f', *values)
        doc['accessors'].append(dict(bufferView=view(data), componentType=5126, count=len(values)//width,
                                     type=kind, **fields))
        return len(doc['accessors']) - 1

    def png(image):
        output = io.BytesIO()
        image.save(output, format='PNG')
        return output.getvalue()

    # UE supplies the eye glint as a single-channel mask. In glTF a neutral
    # emissive RGB map keeps this tiny highlight legible in a shadowed face.
    with Image.open(directory / (EYE_LIGHT+'.png')) as mask:
        highlight = png(mask.getchannel('R').convert('RGB'))
    with Image.open(directory / (EYES+'.png')) as iris, Image.open(directory / (EYE_FIBERS+'.png')) as fibers:
        base = iris.convert('RGB')
        lifted = base.point(lambda c: min(255, round(c*1.38)))
        iris_map = png(Image.composite(lifted, base, fibers.getchannel('R').resize(base.size)))
    images = [(directory/(BODY+'.png')).read_bytes(), iris_map, (directory/(EYE_NORMAL+'.png')).read_bytes(), highlight]
    doc['images'] = [{'mimeType': 'image/png', 'bufferView': view(data)} for data in images]
    doc['textures'] = [{'source': i} for i in range(len(images))]
    doc.setdefault('extensionsUsed', []).append('KHR_materials_specular')
    for material in doc['materials']:
        eye = 'eye' in material['name'].lower()
        material['pbrMetallicRoughness'] = {'baseColorTexture': {'index': int(eye)}, 'metallicFactor': 0,
                                            'roughnessFactor': .4 if eye else .9}
        if eye:
            material.update(normalTexture={'index': 2, 'scale': .35}, emissiveTexture={'index': 3},
                            emissiveFactor=[1, 1, 1], extensions={'KHR_materials_specular': {'specularFactor': .18}})
    for mesh in doc['meshes']:
        for primitive in mesh['primitives']:
            primitive['attributes'].pop('COLOR_0', None)  # Unreal fur mask, not albedo
    add_work_cloak(doc, directory, view, floats)

    nodes = {n.get('name'): i for i, n in enumerate(doc['nodes'])}
    doc['animations'] = []
    for label, path in CLIPS.items():
        chunks = animation_chunks(directory / (path + '.psa'))
        bones, stride, count = chunks['BONENAMES']
        info = chunks['ANIMINFO'][0]
        frames, = struct.unpack_from('<i', info, 164)
        rate, = struct.unpack_from('<f', info, 152)
        keys, size, nkeys = chunks['ANIMKEYS']
        scales, ssize, nscales = chunks['SCALEKEYS']
        if frames < 2 or rate <= 0 or size != 32 or ssize != 16 or nkeys != nscales or nkeys != frames * count:
            raise ValueError('大喵动作采样格式不兼容')
        times = [frame * frames / (rate * (frames - 1)) for frame in range(frames)]
        timeline = floats(times, 'SCALAR', 1, min=[0], max=[times[-1]])
        single = floats([0], 'SCALAR', 1, min=[0], max=[0])
        clip = {'name': label, 'channels': [], 'samplers': []}
        for bone in range(count):
            name = bytes(bones[bone*stride:bone*stride+64]).split(b'\0')[0].decode()
            if name not in nodes:
                continue
            index = nodes[name]
            node = doc['nodes'][index]
            bind_scale = node.get('scale', [1, 1, 1])
            positions, rotations, scaling = [], [], []
            for frame in range(frames):
                offset = frame * count + bone
                x, y, z, qx, qy, qz, qw, _ = struct.unpack_from('<8f', keys, offset*size)
                sx, sy, sz, _ = struct.unpack_from('<4f', scales, offset*ssize)
                # Undo the PSA writer's Y mirror, then use the mesh writer's Y/Z swap.
                positions.append((0 if bone == 0 else x*.01, z*.01, 0 if bone == 0 else -y*.01))
                q = (qx, qz, -qy, qw if bone == 0 else -qw)
                if rotations and sum(a*b for a, b in zip(q, rotations[-1])) < 0:
                    q = tuple(-v for v in q)
                rotations.append(q)
                scaling.append((sx*bind_scale[0], sz*bind_scale[1], sy*bind_scale[2]))
            for prop, track, rest in [('translation', positions, [0, 0, 0]), ('rotation', rotations, [0, 0, 0, 1]),
                                      ('scale', scaling, [1, 1, 1])]:
                first = track[0]
                if all(all(abs(a-b) < 1e-6 for a, b in zip(sample, first)) for sample in track):
                    bind = node.get(prop, rest)
                    if all(abs(a-b) < 1e-5 for a, b in zip(first, bind)) or (
                            prop == 'rotation' and all(abs(a+b) < 1e-5 for a, b in zip(first, bind))):
                        continue
                    track = [first]
                sampler = len(clip['samplers'])
                values = [value for sample in track for value in sample]
                output = floats(values, 'VEC' + str(len(first)), len(first))
                clip['samplers'].append({'input': single if len(track) == 1 else timeline, 'output': output})
                clip['channels'].append({'sampler': sampler, 'target': {'node': index, 'path': prop}})
        if not clip['channels']:
            raise ValueError('大喵动作没有匹配的骨骼')
        doc['animations'].append(clip)

    binary.extend(b'\0' * (-len(binary) % 4))
    from asset_pipeline.momo_legs import long_legs, grounded_root_track
    long_legs(doc, binary)
    for clip in doc['animations']:
        root, timeline, values = grounded_root_track(doc, binary, clip)
        track = {'node': root, 'path': 'translation'}
        channel = next((c for c in clip['channels'] if c['target'] == track), None)
        sampler = {'input': timeline, 'output': floats(values, 'VEC3', 3)}
        if channel:
            clip['samplers'][channel['sampler']] = sampler
        else:
            clip['channels'].append({'sampler': len(clip['samplers']), 'target': track})
            clip['samplers'].append(sampler)
    doc['buffers'][0]['byteLength'] = len(binary)
    header = json.dumps(doc, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 4)
    destination.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, 28+len(header)+len(binary), len(header), b'JSON')
                            + header + struct.pack('<I4s', len(binary), b'BIN\0') + binary)


def avatar(runtime, executable):
    target = runtime.directory / 'pov-momo-long-legs-v2.glb'
    with runtime.lock:
        if target.is_file():
            return target
        if not executable:
            raise ValueError('请安装支持大喵动作的本地解析器')
        with tempfile.TemporaryDirectory(prefix='pov-momo-', dir=runtime.directory) as temp:
            directory = Path(temp)
            worker = ParserWorker(executable, runtime.config, runtime.storage.cache / 'parser-temp')
            try:
                if not worker.info.get('animations'):
                    raise ValueError('当前解析器需要更新以支持大喵骨骼动画')
                textures = [BODY, EYES, EYE_LIGHT, EYE_NORMAL, EYE_FIBERS, CLOTH, FABRIC, PATCH]
                for fmt, paths in [('glb', [MODEL, CLOAK]), ('png', textures), ('psa', CLIPS.values())]:
                    packages = [runtime.select(path + '.uasset')['package'] for path in paths]
                    if worker.export(packages, directory, fmt).get('errors'):
                        raise ValueError('游戏中的大喵资源转换失败：' + fmt)
            finally:
                worker.close()
            ready = directory / 'avatar.glb'
            assemble(directory, ready)
            if not runtime.current(force=True):
                raise ValueError('游戏版本已变化，请重新校验')
            os.replace(ready, target)
        return target
