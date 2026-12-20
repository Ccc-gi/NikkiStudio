"""Read the current game's home river footprint and preview material inputs on demand."""
import json
import math
from adapters.package_paths import REFERENCE_ROOTS
from pathlib import Path

from asset_pipeline.runtime import glb_document, package_path

MAP = 'X6Game/Content/__Bigworld__/D_NikkiHome01_P_PP/PC/GeneratedLevels/Public/D_NikkiHome01_FX_PP.umap'
MESH = 'X6Game/Content/Assets/W01/W01_A01_Shared/PCG_Meshs/S_PCG_NikkiHome_RiverBend_01.uasset'
REFERENCE = '/Game/Assets/W01/W01_A01_Shared/PCG_Meshs/S_PCG_NikkiHome_RiverBend_01'
MATERIAL = 'X6Game/Content/Assets/W01/W01_Shared/MAT_LIBS/WATER/MI_River_SLW_Home.uasset'


def _water_material(runtime, assets):
    properties = runtime.directory / 'properties'
    runtime.export([MATERIAL], properties, 'json')
    instance = next((o for o in runtime.read_objects(properties, MATERIAL)
                     if o.get('Type') == 'MaterialInstanceConstant'), {})
    props = instance.get('Properties') or {}

    def overrides(field):
        return {p.get('ParameterInfo', {}).get('Name'): p.get('ParameterValue')
                for p in (props.get(field) or []) if isinstance(p, dict)}

    result = {}
    tint = overrides('VectorParameterValues').get('WaterBaseColor')
    if isinstance(tint, dict):
        color = [tint.get(key) for key in ('R', 'G', 'B')]
        if all(isinstance(value, (int, float)) and 0 <= value <= 1 for value in color):
            result['color'] = color
    roughness = overrides('ScalarParameterValues').get('Roughness')
    if isinstance(roughness, (int, float)) and 0 <= roughness <= 1:
        result['roughness'] = roughness

    normal = overrides('TextureParameterValues').get('Normal')
    reference = normal.get('ObjectPath') if isinstance(normal, dict) else None
    if isinstance(reference, str) and reference.startswith(REFERENCE_ROOTS):
        try:
            package = package_path(reference)
            target = assets / Path(package).with_suffix('.png')
            if not target.is_file():
                runtime.export([package], assets, 'png')
            if target.is_file():
                result['normal'] = '/asset/' + runtime.version + '/' + target.relative_to(assets).as_posix()
        except (OSError, ValueError):
            pass  # A missing detail map leaves the preview's procedural ripples active.
    return result


def river_descriptor(runtime):
    if not runtime.config.get('parserWorker'):
        raise ValueError('家园河流需要常驻资源解析器')
    migrated = 'X6Game/Plugins/GameFeatures/GF_FG_NikkiHome/Content/Assets/NHBldg/S_NHBldg_River_01/S_NHBldg_River_01.uasset'
    mesh = migrated if migrated in runtime.by_package else MESH
    reference = '/GF_FG_NikkiHome/Assets/NHBldg/S_NHBldg_River_01/S_NHBldg_River_01' if mesh == migrated else REFERENCE
    assets = runtime.directory / 'assets'
    mesh_file = assets / Path(mesh).with_suffix('.glb')
    if not mesh_file.is_file():
        runtime.export([mesh], assets, 'glb')
    glb_document(mesh_file)
    maps = runtime.directory / 'home-map'
    map_file = maps / Path(MAP).with_suffix('.json')
    if not map_file.is_file():
        # The normal package index deliberately contains only .uasset files.
        # This one fixed, trusted map is loaded directly by the mounted worker.
        with runtime._worker_guard:
            if runtime.worker is None:
                from asset_pipeline.worker import ParserWorker
                runtime.worker = ParserWorker(runtime.config['parserWorker'], runtime.config,
                                              runtime.storage.cache / 'parser-temp')
            runtime.worker.export([MAP], maps, 'json')
    objects = json.loads(map_file.read_text(encoding='utf-8'))
    candidates = [obj for obj in objects if obj.get('Type') in ('StaticMeshComponent', 'BP_RuntimeNavWaterComponent_C')
                  and obj.get('Properties', {}).get('KnownMeshName') == reference]
    if len(candidates) != 1:
        raise ValueError('无法确定游戏河流的位置')
    props = candidates[0].get('Properties', {})
    if candidates[0].get('Type') == 'BP_RuntimeNavWaterComponent_C':
        parent_path = (props.get('AttachParent') or {}).get('ObjectPath', '')
        parent_index = int(parent_path.rsplit('.', 1)[-1])
        parent = objects[parent_index].get('Properties', {})
        if any(parent.get('RelativeRotation', {}).values()) or props.get('RelativeLocation'):
            raise ValueError('河流父级变换尚未支持')
        props = parent
    pos = props.get('RelativeLocation', {})
    if any(not isinstance(pos.get(k), (int, float)) or not math.isfinite(pos[k]) for k in ('X', 'Y', 'Z')):
        raise ValueError('游戏河流位置数据不完整')
    descriptor = {'schema': 1, 'mesh': runtime.asset_url(mesh),
                  'position': [pos['X'] / 100, pos['Z'] / 100, pos['Y'] / 100],
                  'source': 'game-water-collision'}
    try:
        descriptor['material'] = _water_material(runtime, assets)
    except (OSError, ValueError):
        pass  # Geometry and placement remain usable when the source material changes.
    return descriptor
