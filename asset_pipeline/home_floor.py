"""Load only the game's home-island build surface for lightweight previews."""
import json
from pathlib import Path
from adapters.package_paths import home_package, CONTENT_ROOTS
from asset_pipeline.runtime import glb_document

MAP = 'X6Game/Content/__Bigworld__/D_NikkiHome01_P_PP/PC/GeneratedLevels/Public/Tile_NHFoliage01_PP.umap'
MESH = 'X6Game/Content/UI/SysHome/Assets/NHBldg/S_NHBldg_Foundation_15/S_NHBldg_Foundation_15.uasset'
REF = '/Game/UI/SysHome/Assets/NHBldg/S_NHBldg_Foundation_15/S_NHBldg_Foundation_15'

def home_floor(runtime):
    if not runtime.config.get('parserWorker'):
        raise ValueError('游戏地面需要常驻资源解析器')
    mesh = home_package(runtime, MESH)
    reference = REF if mesh == MESH else '/GF_FG_NikkiHome/' + mesh.removeprefix(CONTENT_ROOTS[1]).removesuffix('.uasset')
    assets = runtime.directory / 'assets'
    glb = assets / Path(mesh).with_suffix('.glb')
    if not glb.is_file():
        runtime.export([mesh], assets, 'glb')
    glb_document(glb)
    maps = runtime.directory / 'home-map'
    file = maps / Path(MAP).with_suffix('.json')
    if not file.is_file():
        with runtime._worker_guard:
            if runtime.worker is None:
                from asset_pipeline.worker import ParserWorker
                runtime.worker = ParserWorker(runtime.config['parserWorker'], runtime.config, runtime.storage.cache / 'parser-temp')
            runtime.worker.export([MAP], maps, 'json')
    objects = json.loads(file.read_text(encoding='utf8'))
    matches = [o.get('Properties', {}) for o in objects if o.get('Type') == 'StaticMeshComponent'
               and o.get('Properties', {}).get('KnownMeshName') == reference]
    if len(matches) != 1:
        raise ValueError('无法确定游戏空岛地面的位置')
    p = matches[0]
    return {'schema': 1, 'path': runtime.asset_url(mesh), 'location': p.get('RelativeLocation', {}),
            'rotation': p.get('RelativeRotation', {}), 'scale': p.get('RelativeScale3D', {})}
