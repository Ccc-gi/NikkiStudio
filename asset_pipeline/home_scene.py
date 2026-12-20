"""Read fixed public-scene instances from the installed home map."""
import json
import math
from adapters.package_paths import REFERENCE_ROOTS, home_package
from pathlib import Path
from asset_pipeline.runtime import package_path, glb_document

BASE = 'X6Game/Content/__Bigworld__/D_NikkiHome01_P_PP/PC/GeneratedLevels/Public/'
MAPS = [BASE + 'SubLevel0_0_1_PP.umap', BASE + 'SubLevel0_1_1_PP.umap',
        BASE + 'Tile_NHFoliage01_PP.umap', BASE + 'D_NikkiHome01_LA_07_PP.umap']
AREA_MAP = 'X6Game/Content/Maps/NikkiHome/Area_Open.umap'
ISLAND_UNDERSIDE = {f'S_NHNature_Stone_{number}' for number in ('17', '20', '21', '24', '25', '26')}
SHORE_MATERIALS = {name: f'X6Game/Content/UI/SysHome/Assets/NHMaterial/NHGround/{name}.uasset'
                   for name in ('MI_NH_Ground_10', 'MI_NH_Ground_11')}


def shore_layers(runtime):
    """Extract the three additional terrain layers referenced by each UE material."""
    properties, assets = runtime.directory / 'properties', runtime.directory / 'assets'
    materials = {name: home_package(runtime, package) for name, package in SHORE_MATERIALS.items()}
    runtime.export(list(materials.values()), properties, 'json')
    wanted = {}
    for name, package in materials.items():
        objects = runtime.read_objects(properties, package)
        obj = next((x for x in objects if x.get('Name') == name), {})
        params = {x.get('ParameterInfo', {}).get('Name'): (x.get('ParameterValue') or {}).get('ObjectPath')
                  for x in obj.get('Properties', {}).get('TextureParameterValues', [])}
        layers = []
        for index in (2, 3, 4):
            ref = params.get(f'Layer 0{index} Terrain T2DArray')
            package_ref = package_path(ref) if isinstance(ref, str) and ref.startswith(REFERENCE_ROOTS) else None
            if not package_ref or package_ref not in runtime.by_package:
                layers = []
                break
            layers.append(package_ref)
        if layers:
            wanted[name] = layers
    if wanted:
        runtime.export(sorted({p for layers in wanted.values() for p in layers}), assets, 'png')
    result = {}
    for name, packages in wanted.items():
        urls = []
        for package in packages:
            file = assets / Path(package).with_suffix('.png')
            layer = file.with_name(file.stem + '_LAYER0.png')
            file = layer if layer.is_file() else file
            if not file.is_file():
                urls = []
                break
            urls.append('/asset/' + runtime.version + '/' + file.relative_to(assets).as_posix())
        if urls:
            result[name] = urls
    return result


def central_boundary(objects):
    """Trace the game's central closed area from its authored spline segments."""
    actor = 'PCG_SplineMesh_MulArray_C_5'
    root = next((o.get('Properties', {}) for o in objects if o.get('Type') == 'SceneComponent'
                 and actor in o.get('Outer', {}).get('ObjectName', '')), None)
    if root is None:
        raise ValueError('未找到中央区域的游戏坐标')
    segments = []
    for obj in objects:
        if obj.get('Type') != 'SplineMeshComponent' or actor not in obj.get('Outer', {}).get('ObjectName', ''):
            continue
        params = obj.get('Properties', {}).get('SplineParams', {})
        a, b = params.get('StartPos'), params.get('EndPos')
        if isinstance(a, dict) and isinstance(b, dict):
            segments.append(((a['X'], a['Y']), (b['X'], b['Y'])))
    if len(segments) < 3:
        raise ValueError('中央区域样条不完整')
    endpoints = [(i, j, p) for i, edge in enumerate(segments) for j, p in enumerate(edge)]
    start = next(((i, j) for i, j, p in endpoints if not any(
        k != i and math.dist(p, q) <= 2 for k, _, q in endpoints)), None)
    if start is None:
        start = (0, 0)
    first, side = start
    chain = [segments[first][side], segments[first][1-side]]
    remaining = segments[:first] + segments[first+1:]
    while remaining:
        end = chain[-1]
        index, distance, reverse = min(
            ((i, math.hypot(end[0]-p[0], end[1]-p[1]), j == 1)
             for i, edge in enumerate(remaining) for j, p in enumerate(edge)), key=lambda row: row[1])
        if distance > 2:
            raise ValueError('中央区域样条未连续')
        edge = remaining.pop(index)
        chain.append(edge[0] if reverse else edge[1])
    if math.dist(chain[0], chain[-1]) > 100:
        raise ValueError('中央区域样条未闭合')
    location = root.get('RelativeLocation', {})
    yaw = math.radians(root.get('RelativeRotation', {}).get('Yaw', 0))
    co, si = math.cos(yaw), math.sin(yaw)
    return [[(x*co-y*si+location.get('X', 0))/100,
             (x*si+y*co+location.get('Y', 0))/100] for x, y in chain[:-1]]


def public_scene(runtime, *, include_materials=False):
    if not runtime.config.get('parserWorker'):
        raise ValueError('家园场景需要常驻资源解析器')
    maps = runtime.directory / 'home-map'
    area_map = home_package(runtime, AREA_MAP)
    missing = [p for p in [*MAPS, area_map] if not (maps / Path(p).with_suffix('.json')).is_file()]
    if missing:
        with runtime._worker_guard:
            if runtime.worker is None:
                from asset_pipeline.worker import ParserWorker
                runtime.worker = ParserWorker(runtime.config['parserWorker'], runtime.config,
                                              runtime.storage.cache / 'parser-temp')
            runtime.worker.export(missing, maps, 'json')
    components, splines = [], []
    for source in MAPS:
        objects = json.loads((maps / Path(source).with_suffix('.json')).read_text(encoding='utf-8'))
        roots = {o.get('Outer', {}).get('ObjectName'): o.get('Properties', {}) for o in objects
                 if o.get('Type') == 'SceneComponent'}
        for obj in objects:
            kind = obj.get('Type')
            if kind == 'SplineMeshComponent' and source.endswith('SubLevel0_1_1_PP.umap'):
                props = obj.get('Properties', {}); ref = props.get('KnownMeshName')
                root = roots.get(obj.get('Outer', {}).get('ObjectName'))
                params = props.get('SplineParams')
                if isinstance(ref, str) and ref.startswith(REFERENCE_ROOTS) and root and isinstance(params, dict):
                    package = package_path(ref)
                    if package in runtime.by_package and all(k in params for k in ('StartPos','EndPos','StartTangent','EndTangent')):
                        splines.append({'package': package, 'location': root.get('RelativeLocation', {}),
                                        'rotation': root.get('RelativeRotation', {}), 'spline': params})
                continue
            if kind not in ('InstancedStaticMeshComponent', 'FoliageInstancedStaticMeshComponent', 'StaticMeshComponent'):
                continue
            props = obj.get('Properties', {})
            ref = props.get('KnownMeshName')
            if not isinstance(ref, str) or not ref.startswith(REFERENCE_ROOTS):
                continue
            if source.endswith('D_NikkiHome01_LA_07_PP.umap'):
                # This layer also contains distant scenery and duplicated foliage.
                # Only the six original rock components beneath the home island
                # belong to the island underside.
                if (kind != 'StaticMeshComponent' or ref.rsplit('/', 1)[-1] not in ISLAND_UNDERSIDE
                        or props.get('RelativeLocation', {}).get('Z', 0) >= -600):
                    continue
            package = package_path(ref)
            if package not in runtime.by_package:
                continue
            transforms = ([entry['TransformData'] for entry in obj.get('PerInstanceSMData', [])
                           if isinstance(entry.get('TransformData'), dict)]
                          if kind in ('InstancedStaticMeshComponent', 'FoliageInstancedStaticMeshComponent') else [{}])
            if transforms:
                components.append({'package': package, 'location': props.get('RelativeLocation', {}),
                                   'rotation': props.get('RelativeRotation', {}),
                                   'scale': props.get('RelativeScale3D', {}), 'instances': transforms,
                                   'heightCue': source.endswith(('SubLevel0_0_1_PP.umap', 'SubLevel0_1_1_PP.umap'))})
    packages = sorted({c['package'] for c in components + splines})
    assets = runtime.directory / 'assets'
    pending = [p for p in packages if not (assets / Path(p).with_suffix('.glb')).is_file()]
    if pending:
        runtime.export(pending, assets, 'glb')
    valid = set()
    for package in packages:
        try:
            glb_document(assets / Path(package).with_suffix('.glb'))
            valid.add(package)
        except (OSError, ValueError):
            pass
    result = [{**c, 'path': runtime.asset_url(c['package'])} for c in components if c['package'] in valid]
    spline_result = [{**c, 'path': runtime.asset_url(c['package'])} for c in splines if c['package'] in valid]
    area = json.loads((maps / Path(area_map).with_suffix('.json')).read_text(encoding='utf-8'))
    try:
        boundary, boundary_error = central_boundary(area), None
    except (ValueError, KeyError, TypeError) as exc:
        boundary, boundary_error = [], str(exc)
    # Plant placements provide approximate height cues for the reconstructed
    # garden. They are not a replacement for the game's missing terrain mesh.
    anchors = []
    for component in result:
        if not component['heightCue']:
            continue
        name = component['package'].lower()
        if not any(word in name for word in ('shrub', 'alder', 'oaktree')):
            continue
        loc = component['location']; rot = component['rotation']
        scale = component['scale']; angle = math.radians(rot.get('Yaw', 0))
        co, si = math.cos(angle), math.sin(angle)
        for instance in component['instances']:
            translation = instance.get('Translation', {})
            x = translation.get('X', 0)*scale.get('X', 1)
            y = translation.get('Y', 0)*scale.get('Y', 1)
            z = loc.get('Z', 0)+translation.get('Z', 0)*scale.get('Z', 1)
            if 0 < z < 650:
                anchors.append([(loc.get('X', 0)+co*x-si*y)/100,
                                (loc.get('Y', 0)+si*x+co*y)/100, z/100])
    scene = {'schema': 1, 'components': result, 'missingModels': len(packages) - len(valid),
             'centralBoundary': boundary, 'centralBoundaryError': boundary_error, 'heightAnchors': anchors,
             'shoreLayers': shore_layers(runtime), 'splines': spline_result}

    if include_materials:
        from asset_pipeline.materials import prepare_materials
        try:
            prepare_materials(runtime, sorted(valid))
            scene['materials'] = {
                runtime.asset_url(package): json.loads(
                    (runtime.directory / 'materials' / Path(package).with_suffix('.json')).read_text(encoding='utf-8'))
                for package in valid}
        except (OSError, ValueError, KeyError):
            # A single unsupported material must not prevent other meshes from loading.
            # The client can still request each descriptor through /api/material/.
            if not runtime.current(force=True):
                raise ValueError('游戏在公共场景材质转换期间更新，请重新校验')
    return scene
