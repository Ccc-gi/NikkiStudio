import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from asset_pipeline.ground import ground_descriptor

SLOPE = 'X6Game/Content/UI/SysHome/Assets/NHNature/S_NHNature_SlopeStone_50m_01/S_NHNature_SlopeStone_50m_01.uasset'
STONE = 'X6Game/Content/UI/SysHome/Assets/NHNature/S_NHNature_Stone_04/S_NHNature_Stone_04.uasset'
SLOT = {'name': 'MI_NH_Ground_10b', 'layeredTerrain': True,
        'color': '/asset/v/X6Game/Content/T_NH_Grass_01_Array_LAYER0.ktx2',
        'normal': '/asset/v/X6Game/Content/T_NH_Grass_01_Array_LAYER1.ktx2',
        'orm': '/asset/v/X6Game/Content/T_NH_Grass_01_Array_LAYER2.ktx2',
        'uvRepeat': 10.0, 'tint': [.71, .82, .61], 'normalIntensity': .5, 'ormLayout': 'OR'}
RIM = {'name': 'MI_NHNature_Stone_04', 'topGrass': '/asset/v/X6Game/Content/T_NH_Stone_Grass.ktx2',
       'color': '/asset/v/X6Game/Content/T_Stone_04.ktx2', 'normal': '/asset/v/X6Game/Content/T_Stone_04_N.ktx2'}


class GroundTests(unittest.TestCase):
    def runtime(self, folder, slots, packages=None, extra=None):
        """Write material plans and expose them through a minimal runtime stub."""
        plans = {SLOPE: slots, **(extra or {})}
        for package, plan in plans.items():
            material = Path(folder) / 'materials' / Path(package).with_suffix('.json')
            material.parent.mkdir(parents=True, exist_ok=True)
            material.write_text(json.dumps(plan), encoding='utf-8')
        known = packages if packages is not None else {package: {} for package in plans}
        return SimpleNamespace(directory=Path(folder), by_package=known)

    def test_prefers_named_ground_material_and_derives_tile_size(self):
        with tempfile.TemporaryDirectory() as folder:
            runtime = self.runtime(folder, {'MI_NH_Ground_10b': SLOT, 'MI_Other': {'color': '/asset/v/x.ktx2'}})
            with patch('asset_pipeline.ground.prepare_materials'):
                result = ground_descriptor(runtime)
                self.assertEqual(result['schema'], 2)
                self.assertEqual(result['descriptor']['name'], 'MI_NH_Ground_10b')
                self.assertEqual(result['referenceMetres'], 50.0)
                self.assertEqual(result['tileMetres'], 5.0)
                # No rock package is installed, so the island keeps a grass rim.
                self.assertIsNone(result['cliff'])

    def test_falls_back_to_layered_grass_slot(self):
        with tempfile.TemporaryDirectory() as folder:
            runtime = self.runtime(folder, {'MI_Custom': dict(SLOT, name='MI_Custom')})
            with patch('asset_pipeline.ground.prepare_materials'):
                self.assertEqual(ground_descriptor(runtime)['descriptor']['name'], 'MI_Custom')

    def test_uses_grass_topped_rock_for_the_island_rim(self):
        with tempfile.TemporaryDirectory() as folder:
            runtime = self.runtime(folder, {'MI_NH_Ground_10b': SLOT}, extra={STONE: {'MI_NHNature_Stone_04': RIM}})
            with patch('asset_pipeline.ground.prepare_materials'):
                result = ground_descriptor(runtime)
                self.assertEqual(result['cliff']['name'], 'MI_NHNature_Stone_04')
                self.assertEqual(result['cliffSource'], STONE)

    def test_skips_slopes_without_terrain_slot_and_reports_failure(self):
        with tempfile.TemporaryDirectory() as folder:
            runtime = self.runtime(folder, {'MI_Rock': {'color': '/asset/v/rock.ktx2'}},
                                   packages={SLOPE: {}, 'X6Game/Content/Other.uasset': {}})
            with patch('asset_pipeline.ground.prepare_materials'):
                with self.assertRaisesRegex(ValueError, '未找到可用的地面草皮材质'):
                    ground_descriptor(runtime)


if __name__ == '__main__':
    unittest.main()
