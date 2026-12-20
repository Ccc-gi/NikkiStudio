import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import audit_release as release


class ReleaseInputsTest(unittest.TestCase):
    def test_source_includes_documented_scripts_and_screenshots(self):
        files = {p.relative_to(release.ROOT).as_posix() for p in release.release_files()}
        self.assertIn('scripts/scene-cli.mjs', files)
        self.assertIn('scripts/manage_cache.py', files)
        self.assertTrue(release.DOC_SCREENSHOTS.issubset(files))
        self.assertEqual([name for name in files if name.startswith('examples/')], [release.EXAMPLE])

    def test_example_contains_only_layout_data(self):
        data = json.loads((release.ROOT / release.EXAMPLE).read_text(encoding='utf-8'))
        self.assertEqual(set(data), {'PlaceInfo'})
        self.assertEqual(len(data['PlaceInfo']), 2907)
        for i, item in enumerate(data['PlaceInfo'], 1):
            self.assertEqual(item['InstanceID'], i)
            self.assertIs(type(item['ItemID']), int)
            self.assertFalse(set(item) - {'ItemID', 'InstanceID', 'Location', 'Rotation', 'Scale', 'ColorMap'})
            for key in ('Location', 'Scale', 'Rotation'):
                self.assertEqual(set(item[key]), {'Pitch', 'Yaw', 'Roll'} if key == 'Rotation' else {'X', 'Y', 'Z'})
                self.assertTrue(all(type(n) in (int, float) for n in item[key].values()))
            colors = item.get('ColorMap', [])
            self.assertIsInstance(colors, list)
            self.assertTrue(all(type(c) is int for c in colors))

    def test_untracked_previews_stay_local(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(release, 'ROOT', Path(folder).resolve()):
            root = release.ROOT
            (root / 'frontend/local').mkdir(parents=True)
            for name in ('app.js', 'local/preview.html', '__local_story.html'):
                (root / 'frontend' / name).write_text('preview', encoding='utf-8')
            expected = [root / 'frontend/app.js']
            self.assertEqual(list(release.release_files()), expected)
            (root / '.git').mkdir()
            (root / 'frontend/other.html').write_text('private', encoding='utf-8')
            with patch.object(release.subprocess, 'check_output', return_value=b'frontend/app.js\0'):
                self.assertEqual(list(release.release_files()), expected)
            with patch.object(release.subprocess, 'check_output', return_value=b'frontend/local/preview.html\0'):
                with self.assertRaisesRegex(ValueError, 'outside release allowlist'):
                    list(release.release_files())

    def test_reject_player_filenames_and_invalid_screenshots(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(release, 'ROOT', Path(folder).resolve()):
            doc = release.ROOT / 'README.md'
            doc.write_text('BUILD_SAVEDATA_' + '123456789.json', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'player-specific'):
                release.audit([doc])
            image = release.ROOT / 'docs/images/hanami-arc-interior.jpg'
            image.parent.mkdir(parents=True)
            image.write_bytes(b'\xff\xd8invalid\xff\xd9')
            with self.assertRaisesRegex(ValueError, 'invalid documentation JPEG'):
                release.audit([image])
