import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from asset_pipeline.home_river import MAP, MATERIAL, MESH, REFERENCE, river_descriptor


class HomeRiverTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.assets = root / 'assets'
        mesh = self.assets / Path(MESH).with_suffix('.glb')
        mesh.parent.mkdir(parents=True)
        mesh.touch()
        scene = root / 'home-map' / Path(MAP).with_suffix('.json')
        scene.parent.mkdir(parents=True)
        scene.write_text(json.dumps([{
            'Type': 'StaticMeshComponent',
            'Properties': {'KnownMeshName': REFERENCE, 'RelativeLocation': {'X': 100, 'Y': 200, 'Z': -300}},
        }]), encoding='utf-8')

        self.normal = 'X6Game/Content/Test/Normal.uasset'
        self.instance = [{
            'Type': 'MaterialInstanceConstant',
            'Properties': {
                'VectorParameterValues': [self.parameter('WaterBaseColor', {'R': .2, 'G': .35, 'B': .5})],
                'ScalarParameterValues': [self.parameter('Roughness', .05)],
                'TextureParameterValues': [self.parameter('Normal', {'ObjectPath': '/Game/Test/Normal.0'})],
            },
        }]
        self.runtime = SimpleNamespace(
            config={'parserWorker': 'worker'}, by_package={}, directory=root, version='test-version',
            export=Mock(), read_objects=Mock(return_value=self.instance),
            asset_url=Mock(return_value='/asset/test-version/river.glb'),
        )
        patcher = patch('asset_pipeline.home_river.glb_document')
        patcher.start()
        self.addCleanup(patcher.stop)

    @staticmethod
    def parameter(name, value):
        return {'ParameterInfo': {'Name': name}, 'ParameterValue': value}

    def test_rejects_missing_parser(self):
        with self.assertRaisesRegex(ValueError, '常驻'):
            river_descriptor(SimpleNamespace(config={}))

    def test_exports_referenced_normal_and_returns_version_bound_url(self):
        def export(packages, root, fmt):
            if fmt == 'png':
                target = root / Path(packages[0]).with_suffix('.png')
                target.parent.mkdir(parents=True, exist_ok=True)
                target.touch()

        self.runtime.export.side_effect = export
        river = river_descriptor(self.runtime)
        self.assertEqual(river['position'], [1, -3, 2])
        self.assertEqual(river['mesh'], '/asset/test-version/river.glb')
        self.assertEqual(river['material'], {
            'color': [.2, .35, .5],
            'roughness': .05,
            'normal': '/asset/test-version/X6Game/Content/Test/Normal.png',
        })
        self.runtime.export.assert_any_call([MATERIAL], self.runtime.directory / 'properties', 'json')
        self.runtime.export.assert_any_call([self.normal], self.assets, 'png')
        self.runtime.export.reset_mock()
        self.assertEqual(river_descriptor(self.runtime), river)
        self.runtime.export.assert_called_once_with([MATERIAL], self.runtime.directory / 'properties', 'json')

    def test_plugin_river_uses_attached_root_position(self):
        reference = '/GF_FG_NikkiHome/Assets/NHBldg/S_NHBldg_River_01/S_NHBldg_River_01'
        from adapters.package_paths import package_path
        mesh = package_path(reference)
        self.runtime.by_package[mesh] = [{}]
        target = self.assets / Path(mesh).with_suffix('.glb')
        target.parent.mkdir(parents=True)
        target.touch()
        scene = self.runtime.directory / 'home-map' / Path(MAP).with_suffix('.json')
        scene.write_text(json.dumps([
            {'Type': 'BP_RuntimeNavWaterComponent_C', 'Properties': {
                'KnownMeshName': reference, 'AttachParent': {'ObjectPath': '/Game/Map.1'}}},
            {'Type': 'SceneComponent', 'Properties': {
                'RelativeLocation': {'X': 100, 'Y': 200, 'Z': -300}}},
        ]), encoding='utf-8')
        self.assertEqual(river_descriptor(self.runtime)['position'], [1, -3, 2])
        self.runtime.asset_url.assert_called_with(mesh)

    def test_preview_remains_usable_when_normal_or_material_is_unavailable(self):
        self.runtime.export.side_effect = [None, ValueError('texture export failed')]
        river = river_descriptor(self.runtime)
        self.assertEqual(river['material'], {'color': [.2, .35, .5], 'roughness': .05})

        self.runtime.export.side_effect = ValueError('material export failed')
        fallback = river_descriptor(self.runtime)
        self.assertNotIn('material', fallback)
        self.assertEqual(fallback['mesh'], river['mesh'])
        self.assertEqual(fallback['position'], river['position'])


if __name__ == '__main__':
    unittest.main()
