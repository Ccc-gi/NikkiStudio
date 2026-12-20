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
            image = release.ROOT / 'docs/images/hanami-details.jpg'
            image.parent.mkdir(parents=True)
            image.write_bytes(b'\xff\xd8invalid\xff\xd9')
            with self.assertRaisesRegex(ValueError, 'invalid documentation JPEG'):
                release.audit([image])
