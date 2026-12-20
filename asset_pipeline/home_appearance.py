"""Read the installed game's public-area appearance data and placements."""
import hashlib
import json
from pathlib import Path

from adapters.package_paths import CONTENT_ROOTS, package_path
from asset_pipeline.runtime import glb_document
from asset_pipeline.materials import prepare_materials


def field(record, name, default=None):
    return next((value for key, value in record.items() if key.startswith(name + '_')), default)


def appearance_components(static_objects, layer_objects):
    components = []

    def add(mesh, transform, instances, mesh_data, colors=None):
        reference = mesh.get('AssetPathName', '')
        if not reference:
            return
        package = package_path(reference)
        materials = [entry.get('AssetPathName', '') for entry in field(mesh_data, 'Materials', [])]
        if isinstance(colors, list) and colors and len(colors) != len(instances):
            raise ValueError("公共场景实例颜色数量与变换数量不匹配")
        groups = {}
        for index, instance in enumerate(instances):
            color = (colors[index] if colors else None) if isinstance(colors, list) else colors
            groups.setdefault(color, []).append(instance)
        for color, transforms in groups.items():
            components.append({'package': package, 'location': transform.get('Translation', {}),
                               'quaternion': transform.get('Rotation', {}),
                               'scale': transform.get('Scale3D', {}), 'instances': transforms,
                               'materialOverrides': materials, 'colorLayer': color,
                               'heightCue': False})

    for obj in static_objects:
        props = obj.get('Properties', {})
        for row in props.get('StaticMeshData', []):
            if 'HomeDock_BigStar' in field(row, 'Tags', []):
                continue
            mesh_data = field(row, 'MeshData', {})
            add(field(mesh_data, 'Mesh', {}), field(row, 'Transform', {}), [{}],
                mesh_data, field(mesh_data, 'CustomData'))
        for row in props.get('ISMData', []):
            if 'HomeDock_BigStar' in field(row, 'Tags', []):
                continue
            add(field(row, 'Mesh', {}), field(row, 'Transform', {}),
                field(row, 'InstanceTransforms', []), row, field(row, 'CustomData'))
    for obj in layer_objects:
        for row in obj.get('Properties', {}).get('DataList', []):
            if 'HomeDock_BigStar' in field(row, 'Tags', []):
                continue
            for entry in field(row, 'ComponentMeshInfo', []):
                value = entry['Value']
                add(field(value, 'Mesh', {}), field(row, 'Transform', {}),
                    [field(value, 'RelativeTransform', {})], value, field(value, 'CustomData'))
    return components


def public_appearance(runtime, ident, *, include_materials=False):
    if ident not in (1, 2, 3):
        raise ValueError('公共场景配置必须为 1、2 或 3')
    base = CONTENT_ROOTS[1] + 'Config/DesignerConfigs/HomeNew/Dock/DA/'
    packages = [base + f'DA_DockAppearance_{kind}_{ident}.uasset' for kind in ('Static', 'DataLayer')]
    if not all(package in runtime.by_package for package in packages):
        raise ValueError('当前游戏资源未包含这套公共场景配置')
    properties = runtime.directory / 'properties'
    runtime.export(packages, properties, 'json')
    components = appearance_components(*(runtime.read_objects(properties, p) for p in packages))
    models = sorted({c['package'] for c in components})
    assets = runtime.directory / 'assets'
    pending = [p for p in models if not (assets / Path(p).with_suffix('.glb')).is_file()]
    if pending:
        runtime.export(pending, assets, 'glb')
    valid = set()
    for package in models:
        try:
            glb_document(assets / Path(package).with_suffix('.glb'))
            valid.add(package)
        except (OSError, ValueError):
            pass
    result = {'schema': 1, 'appearance': ident, 'components': [], 'missingModels': len(models) - len(valid)}
    material_plans = {}
    for component in components:
        if component['package'] not in valid:
            continue
        package = component['package']
        key = hashlib.sha256(json.dumps([2, package, component['materialOverrides']]).encode()).hexdigest()
        result['components'].append({**component, 'path': runtime.asset_url(package), 'materialKey': key})
        if include_materials and key not in material_plans:
            directory = runtime.directory / 'appearance-materials' / key
            prepare_materials(runtime, [package], overrides={package: component['materialOverrides']},
                              plan_directory=directory)
            material_plans[key] = json.loads((directory / Path(package).with_suffix('.json')).read_bytes())
    if include_materials:
        result['materials'] = material_plans
    return result
