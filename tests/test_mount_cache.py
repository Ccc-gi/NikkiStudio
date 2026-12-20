import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from asset_pipeline import mount_cache


class MountCacheTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.code = patch.object(mount_cache, 'signature', return_value='code-v1')
        self.code.start()
        self.addCleanup(self.code.stop)
        self.runtime = SimpleNamespace(directory=self.folder, version='game-v1')
        for field in mount_cache.FIELDS:
            setattr(self.runtime, field, [] if field in ('records', 'report', 'missing_keys') else {})
        self.runtime.records = [{'package': 'X6Game/Content/Mesh.uasset', 'archive': 'base.utoc'}]
        self.runtime.rows = {'1': {'components': []}}
        self.runtime.mapping = {'1': {'components': []}}
        self.runtime._ui_sources = {'icon.uasset': 'atlas.uasset'}

    def target(self, version='game-v1'):
        return SimpleNamespace(directory=self.folder, version=version)

    def test_restores_index_icons_and_demand_resolved_blueprints(self):
        mount_cache.write(self.runtime)
        (self.folder / 'scene_mapping.json').write_text(json.dumps({'2': {'source': 'blueprint'}}))
        target = self.target()
        self.assertTrue(mount_cache.read(target))
        self.assertEqual(target.by_package['x6game/content/mesh.uasset'], self.runtime.records)
        self.assertEqual(target.ui_packages, {'icon.uasset'})
        self.assertEqual(target.mapping['2']['source'], 'blueprint')
        self.assertEqual(target.rows, self.runtime.rows)

    def test_game_or_code_changes_require_full_validation(self):
        mount_cache.write(self.runtime)
        self.assertFalse(mount_cache.read(self.target('game-v2')))
        with patch.object(mount_cache, 'signature', return_value='code-v2'):
            self.assertFalse(mount_cache.read(self.target()))

    def test_missing_truncated_or_malformed_cache_is_a_miss(self):
        self.assertFalse(mount_cache.read(self.target()))
        for data in ('{', '{}', 'null'):
            (self.folder / 'mount-v1.json').write_text(data)
            self.assertFalse(mount_cache.read(self.target()))
        self.runtime.records = [None]
        mount_cache.write(self.runtime)
        target = self.target()
        self.assertFalse(mount_cache.read(target))
        self.assertFalse(hasattr(target, 'records'))


if __name__ == '__main__':
    unittest.main()
