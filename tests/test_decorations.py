import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from asset_pipeline.decorations import _surface_varieties, _varieties, decorations


def objects():
    flower = {'Type': 'LandscapeGrassType', 'Properties': {'GrassVarieties': [
        {'GrassMesh': {'ObjectPath': '/Game/FlowerMesh.0'}, 'GrassDensity': {'Value': 85},
         'bUsePaperCustomData': True, 'PaperCustomData': 1},
        {'GrassMesh': {'ObjectPath': '/Game/Mobile.0'}, 'GrassDensity': {'Value': 0}},
        {'GrassMesh': {'ObjectPath': '/Game/Override.0'}, 'GrassDensity': {'Value': 85}, 'OverrideMaterials': [{}]}]}}
    shrub = {'Type': 'LandscapeGrassType', 'Properties': {'GrassVarieties': [
        {'GrassMesh': {'ObjectPath': '/Game/ShrubMesh.0'}, 'GrassDensity': {'Value': 10},
         'bUsePaperCustomData': True, 'PaperCustomData': 0}]}}
    return {
        'X6Game/Content/BP.uasset': [{'Type': 'PaperMeshGrassMeshComponent', 'Properties': {
            'StaticMesh': {'ObjectPath': '/Game/Slope.0'}, 'GrassBakedData': {'ObjectPath': '/Game/Bake.0'}}}],
        'X6Game/Content/Bake.uasset': [{'Type': 'MeshGrassBakedData', 'Properties': {
            'PackedResolution': {'X': 2, 'Y': 1}, 'PackedGrassEncodedWeightData': [0, 255],
            'PackedHeightData': [32768, 33318], 'PackedGrassEncodedDisturbData': [0, 2],
            'PackedGrassTypes': [{'ObjectPath': '/Game/Flowers.0'}, None, {'ObjectPath': '/Game/Shrubs.0'}],
            'PackedWeightIndices': [1, 7, 2]}}],
        'X6Game/Content/Flowers.uasset': [flower],
        'X6Game/Content/Shrubs.uasset': [shrub],
    }


class DecorationTests(unittest.TestCase):
    def test_all_packed_types_keep_weights_and_color_layers(self):
        table = objects()
        with tempfile.TemporaryDirectory() as folder:
            calls = []

            def export(packages, root, fmt):
                calls.append((packages, fmt))
                if fmt == 'mesh':
                    for package in packages:
                        file = root / Path(package).with_suffix('.glb')
                        file.parent.mkdir(parents=True, exist_ok=True)
                        file.write_bytes(b'test')

            runtime = SimpleNamespace(directory=Path(folder), rows={'1': {'blueprint': '/Game/BP'}},
                                      by_package={'X6Game/Content/FlowerMesh.uasset': {},
                                                  'X6Game/Content/ShrubMesh.uasset': {}},
                                      export=export,
                                      read_objects=lambda root, package: table[package],
                                      asset_url=lambda p: '/asset/version/' + p.replace('.uasset', '.glb'))
            with patch('asset_pipeline.materials.prepare_materials') as prepare:
                result = decorations(runtime, '1')
                self.assertEqual(result['schema'], 5)
                self.assertEqual(result['weightEncoding'], 'packed-2bit-density')
                self.assertEqual(result['heightEncoding'], 'uint16-centimetres-biased-32768')
                component = result['components'][0]
                self.assertEqual(component['mesh'], 'X6Game/Content/Slope.uasset')
                self.assertEqual(component['weights'], [0, 255])
                self.assertEqual(component['heights'], [32768, 33318])
                self.assertEqual(component['disturb'], [0, 2])
                self.assertEqual([t['weightIndex'] for t in component['types']], [1, 2])
                self.assertEqual([t['field'] for t in component['types']], [0, 2])
                flower, shrub = component['types']
                self.assertEqual(len(flower['varieties']), 1)
                self.assertEqual(flower['varieties'][0]['colorLayer'], 1)
                self.assertEqual(flower['varieties'][0]['density'], 85)
                self.assertEqual(shrub['varieties'][0]['density'], 10)
                self.assertEqual(prepare.call_count, 2)
                count = len(calls)
                self.assertEqual(decorations(runtime, '1'), result)
                self.assertEqual(len(calls), count)
                self.assertEqual(decorations(runtime, '999'), {'components': []})

    def test_terrain_range_keeps_only_the_surface_grass(self):
        grass = {'path': '/asset/v/S_NHNature_Grass_03.glb'}
        flower = {'path': '/asset/v/S_NHNature_Shrub_58.glb'}
        self.assertEqual(_surface_varieties('1170000514', [grass, flower]), [grass])
        self.assertEqual(_surface_varieties('1170000463', [grass, flower]), [grass, flower])
        self.assertEqual(_surface_varieties('1170000470', [flower]), [])
        self.assertEqual(_surface_varieties('1170000515', [flower]), [])

    def test_grass_only_filter_skips_flower_extraction(self):
        grass = objects()['X6Game/Content/Flowers.uasset'][0]['Properties']
        runtime = SimpleNamespace(by_package={'X6Game/Content/FlowerMesh.uasset': {}}, export=None)
        with patch('asset_pipeline.materials.prepare_materials') as prepare:
            self.assertEqual(_varieties(runtime, grass, grass_only=True), [])
            prepare.assert_not_called()

    def test_missing_grass_type_asset_skips_only_that_type(self):
        table = objects()
        table['X6Game/Content/BP.uasset'][0]['Properties']['GrassBakedData'] = {'ObjectPath': '/Game/Bake.0'}
        with tempfile.TemporaryDirectory() as folder:
            def export(packages, root, fmt):
                if fmt == 'mesh':
                    for package in packages:
                        file = root / Path(package).with_suffix('.glb')
                        file.parent.mkdir(parents=True, exist_ok=True)
                        file.write_bytes(b'test')

            runtime = SimpleNamespace(directory=Path(folder), rows={'2': {'blueprint': '/Game/BP'}},
                                      by_package={'X6Game/Content/FlowerMesh.uasset': {},
                                                  'X6Game/Content/ShrubMesh.uasset': {}},
                                      export=export,
                                      read_objects=lambda root, package: table[package],
                                      asset_url=lambda p: '/asset/version/' + p.replace('.uasset', '.glb'))
            broken = dict(table)
            broken['X6Game/Content/Flowers.uasset'] = []
            runtime.read_objects = lambda root, package: broken[package]
            with patch('asset_pipeline.materials.prepare_materials'):
                result = decorations(runtime, '2')
                types = result['components'][0]['types']
                self.assertEqual([t['weightIndex'] for t in types], [2])
                self.assertEqual([t['field'] for t in types], [2])


if __name__ == '__main__':
    unittest.main()
