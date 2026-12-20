import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

from adapters.package_paths import package_path
from adapters.paperbin import parse
from asset_pipeline.worker import ParserWorker
from fixtures import create_game


class PluginPackageTests(unittest.TestCase):
    def test_old_and_plugin_furniture_keep_transforms(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / 'game'
            create_game(root)
            data = (root / 'X6Game/Saved/PaperBin').read_bytes()
            old = b'/Game/UI/SysHome/Assets/Test/S_TestCube.S_TestCube'
            new = b'/GF_FG_NikkiHome/Assets/Test/S_TestCube.S_TestCube'
            updated = data.replace(bytes([len(old)]) + old, bytes([len(new)]) + new)
            before = parse(data)[1170000001]
            after = parse(updated)[1170000001]
            self.assertEqual(after['components'][0]['package'], package_path(new.decode()))
            for field in ('quaternion', 'translation', 'scale'):
                self.assertEqual(before['components'][0][field], after['components'][0][field])
            self.assertEqual(before['staticMeshRootOffset'], after['staticMeshRootOffset'])

    def test_paths_reject_escape_and_unknown_mounts(self):
        self.assertEqual(package_path('/Game/Test/Mesh.Mesh'), 'X6Game/Content/Test/Mesh.uasset')
        for value in ('/Unknown/Mesh', '/GF_FG_NikkiHome/../Mesh',
                      'X6Game/Plugins/Other/Content/Mesh.uasset',
                      'X6Game/Content/../../private/config.json'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                package_path(value)

    def test_plugin_export_is_published_at_archive_path(self):
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp)
            source = output / 'GF_FG_NikkiHome/Assets/Test.glb'
            source.parent.mkdir(parents=True)
            source.write_bytes(b'synthetic model')
            worker = ParserWorker.__new__(ParserWorker)
            worker.request = Mock(return_value={'ok': True, 'errors': []})
            worker.export([], output, 'mesh')
            self.assertEqual((output / package_path('/GF_FG_NikkiHome/Assets/Test').replace('.uasset', '.glb')).read_bytes(),
                             b'synthetic model')
