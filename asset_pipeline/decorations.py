"""Demand-driven discovery of PaperMeshGrass references, separate from mesh slots."""
from pathlib import Path
import json
from backend.storage import write_json

SCHEMA = 5

# The terrain pieces in this range are grass slopes: their bake also lists
# flowers and shrubs, but the editor should show the grass surface only.
GRASS_ONLY_IDS = range(1170000467, 1170000516)


def _surface_varieties(ident, varieties):
    if int(ident) not in GRASS_ONLY_IDS:
        return varieties
    return [variety for variety in varieties
            if '/S_NHNature_Grass_' in (variety.get('path') or '')]


def _density(variety):
    value = variety.get('GrassDensity') or {}
    return value.get('Value', value.get('Default', 0)) if isinstance(value, dict) else value


def _varieties(runtime, grass, *, grass_only=False):
    from asset_pipeline.runtime import package_path
    from asset_pipeline.materials import prepare_materials
    varieties = []
    for variety in grass.get('GrassVarieties', []):
        density = _density(variety)
        mesh_ref = (variety.get('GrassMesh') or {}).get('ObjectPath')
        if not mesh_ref or not density or density <= 0:
            continue
        if variety.get('OverrideMaterials'):
            # Do not quietly render a mesh's default material where an override is required.
            continue
        target = package_path(mesh_ref)
        if grass_only and '/S_NHNature_Grass_' not in target:
            # Skip irrelevant meshes before extraction/material preparation.
            continue
        if target not in runtime.by_package:
            continue
        asset = runtime.directory / 'assets' / Path(target).with_suffix('.glb')
        if not asset.exists():
            runtime.export([target], runtime.directory / 'assets', 'mesh')
        prepare_materials(runtime, [target])
        varieties.append({'path': runtime.asset_url(target), 'density': density,
                          'colorLayer': variety.get('PaperCustomData', 0) if variety.get('bUsePaperCustomData') else None,
                          'randomRotation': variety.get('RandomRotation', False),
                          'alignToSurface': variety.get('AlignToSurface', False),
                          'scale': {axis: variety.get('Scale' + axis, {'Min': 1, 'Max': 1}) for axis in 'XYZ'},
                          'scaling': variety.get('Scaling', 'EGrassScaling::Uniform'),
                          'meshScale': variety.get('GrassMeshScale', {'X': 1, 'Y': 1, 'Z': 1})})
    return varieties


def decorations(runtime, ident):
    from asset_pipeline.runtime import package_path
    row = runtime.rows.get(str(ident), {})
    blueprint = row.get('blueprint')
    if not blueprint:
        return {'components': []}
    root = runtime.directory / 'properties'
    cache = runtime.directory / 'decorations' / (str(int(ident)) + '.json')
    if cache.exists():
        cached = json.loads(cache.read_text(encoding='utf-8'))
        if cached.get('schema') == SCHEMA:
            return cached
    package = package_path(blueprint)
    runtime.export([package], root, 'json')
    components = []
    for obj in runtime.read_objects(root, package):
        if obj.get('Type') != 'PaperMeshGrassMeshComponent':
            continue
        props = obj.get('Properties') or {}
        ref = (props.get('GrassBakedData') or {}).get('ObjectPath')
        mesh = (props.get('StaticMesh') or {}).get('ObjectPath')
        if not ref or not mesh:
            continue
        baked_package = package_path(ref)
        runtime.export([baked_package], root, 'json')
        baked = next((o.get('Properties') or {} for o in runtime.read_objects(root, baked_package)
                      if o.get('Type') == 'MeshGrassBakedData'), {})
        types = []
        weight_indices = baked.get('PackedWeightIndices') or []
        for index, entry in enumerate(baked.get('PackedGrassTypes') or []):
            if not entry or not entry.get('ObjectPath'):
                continue
            grass_package = package_path(entry['ObjectPath'])
            try:
                runtime.export([grass_package], root, 'json')
                grass = next((o.get('Properties') or {} for o in runtime.read_objects(root, grass_package)
                              if o.get('Type') == 'LandscapeGrassType'), {})
            except (OSError, ValueError):
                continue
            varieties = _varieties(runtime, grass, grass_only=int(ident) in GRASS_ONLY_IDS)
            if not varieties:
                continue
            types.append({'path': grass_package, 'field': index,
                          'weightIndex': weight_indices[index] if index < len(weight_indices) else None,
                          'varieties': varieties})
        if types:
            components.append({'mesh': package_path(mesh), 'resolution': baked.get('PackedResolution', {}),
                               # One byte per square metre. Each grass type owns a 2-bit
                               # density (0-3 clumps); heights are uint16 centimetres with
                               # a 32768 bias, exactly the landscape plugin's bake layout.
                               'weights': baked.get('PackedGrassEncodedWeightData', []),
                               'heights': baked.get('PackedHeightData', []),
                               'disturb': baked.get('PackedGrassEncodedDisturbData', []),
                               'types': types})
    result = {'schema': SCHEMA, 'components': components,
              'weightEncoding': 'packed-2bit-density',
              'heightEncoding': 'uint16-centimetres-biased-32768',
              'approximation': 'baked-density-height-field',
              'limitations': '每平方米一个烘焙格：每个草种占 2 bit 密度（0-3 株），高度为 16 bit 厘米；'
                             '花草的逐格随机序列是确定性近似，游戏原生随机数未在资产中保存'}
    write_json(cache, result)
    return result
