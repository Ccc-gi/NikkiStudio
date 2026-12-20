"""Resolve the home ground surface from the same material plan the meshes use."""
import json
import re
from pathlib import Path
from adapters.package_paths import home_package

from asset_pipeline.materials import prepare_materials

# The home island ground is the layered terrain material shared by the slope
# meshes. Prefer a 50 m slope so the shader UV repeat is known in metres.
PREFERRED_SLOPES = (
    'X6Game/Content/UI/SysHome/Assets/NHNature/S_NHNature_SlopeStone_50m_01/S_NHNature_SlopeStone_50m_01.uasset',
    'X6Game/Content/UI/SysHome/Assets/NHNature/S_NHNature_SlopeStone_50m_02/S_NHNature_SlopeStone_50m_02.uasset',
    'X6Game/Content/UI/SysHome/Assets/NHNature/S_NHNature_SlopeStone_20m_01/S_NHNature_SlopeStone_20m_01.uasset',
)
GROUND_MATERIALS = ('MI_NH_Ground_10b', 'MI_NH_Ground_10a', 'MI_Ground_Grass_2')
# The island rim in the game is the grass-topped rock the player builds on.
PREFERRED_CLIFFS = (
    'X6Game/Content/UI/SysHome/Assets/NHNature/S_NHNature_Stone_04/S_NHNature_Stone_04.uasset',
    'X6Game/Content/UI/SysHome/Assets/NHNature/S_NHNature_Stone_05/S_NHNature_Stone_05.uasset',
    'X6Game/Content/UI/SysHome/Assets/NHNature/S_NHNature_RiverStone_01/S_NHNature_RiverStone_01.uasset',
)


def _slope_candidates(runtime):
    for source in PREFERRED_SLOPES:
        package = home_package(runtime, source)
        if package in runtime.by_package:
            yield package
    for package in sorted(runtime.by_package):
        if '/s_nhnature_slopestone_' in package.casefold() and package not in PREFERRED_SLOPES:
            yield package


def _reference_metres(package):
    match = re.search(r'SlopeStone_(\d+)m', package)
    return float(match.group(1)) if match else 50.0


def _plans(runtime, package):
    file = runtime.directory / 'materials' / Path(package).with_suffix('.json')
    return json.loads(file.read_text(encoding='utf-8'))


def _terrain_slot(slots):
    for name in GROUND_MATERIALS:
        if name in slots:
            return slots[name]
    return next((slot for slot in slots.values()
                 if slot.get('layeredTerrain') and 'Grass' in (slot.get('color') or '')), None)


def _cliff_slot(slots):
    """Pick a rock material with the game's grass overlay for the island rim."""
    for slot in slots.values():
        if slot.get('topGrass') and slot.get('color'):
            return slot
    return next((slot for slot in slots.values()
                 if slot.get('color') and re.search(r'stone|rock', slot.get('name') or '', re.I)), None)


def cliff_descriptor(runtime):
    """Return the rock descriptor used by the island rim, or ``None``.

    The rim is optional: the editor still shows a correct grass plateau when the
    local game has no matching rock material.
    """
    candidates = [home_package(runtime, package) for package in PREFERRED_CLIFFS
                  if home_package(runtime, package) in runtime.by_package]
    extra = [package for package in sorted(runtime.by_package)
             if ('/S_NHNature_Stone_' in package or '/S_NHNature_RiverStone_' in package)
             and package not in candidates]
    candidates += extra[:8]
    for package in candidates:
        try:
            prepare_materials(runtime, [package])
            slot = _cliff_slot(_plans(runtime, package))
        except (OSError, ValueError):
            continue
        if slot and slot.get('color'):
            return {'descriptor': slot, 'source': package}
    return None


def ground_descriptor(runtime):
    """Return the ground material descriptor plus its real-world tile size.

    `descriptor` is the same shape the furniture material pipeline consumes, so
    the browser can build the ground with the exact game textures and tiling.
    `tileMetres` converts the shader UV repeat on the source slope into a world
    size, which keeps the ground texel density identical to the game.
    """
    tried = []
    for package in _slope_candidates(runtime):
        if package in tried:
            continue
        tried.append(package)
        try:
            prepare_materials(runtime, [package])
            slot = _terrain_slot(_plans(runtime, package))
        except (OSError, ValueError):
            continue
        if not slot or not slot.get('color'):
            continue
        repeat = slot.get('uvRepeat') or 1
        rim = cliff_descriptor(runtime)
        return {'schema': 2, 'source': package, 'descriptor': slot,
                'cliff': rim['descriptor'] if rim else None,
                'cliffSource': rim['source'] if rim else None,
                'referenceMetres': _reference_metres(package),
                'tileMetres': round(_reference_metres(package) / max(1.0, float(repeat)), 4)}
    raise ValueError('未找到可用的地面草皮材质')
