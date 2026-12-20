import json
import queue
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from asset_pipeline.runtime import Runtime


class ItemPreparationTests(unittest.TestCase):
    def test_item_preparation_preserves_scene_progress_and_material_failure_fallback(self):
        with tempfile.TemporaryDirectory() as folder:
            runtime = Runtime.__new__(Runtime)
            runtime.directory = Path(folder)
            package = 'X6Game/Content/Test.uasset'
            runtime.mapping = {'1': {'path': '/asset/test/Test.glb', 'components': [{'package': package}]}}
            runtime.lock = threading.RLock()
            runtime._asset_guard = threading.Lock()
            runtime._asset_pending = {}
            runtime._asset_queue = queue.Queue()
            runtime._asset_thread = None
            runtime.scene_progress = {'state': 'running', 'message': 'existing scene'}
            runtime.prepared_geometry = {'existing': True}
            runtime.asset_url = lambda p: '/asset/test/' + p
            runtime.dye_manifest = lambda ids: {'parts': {}, 'configs': {}, 'materials': {}}
            runtime.current = lambda **kwargs: True
            model = runtime.directory / 'assets' / Path(package).with_suffix('.glb')
            model.parent.mkdir(parents=True)
            model.touch()
            plan = runtime.directory / 'materials' / Path(package).with_suffix('.json')
            plan.parent.mkdir(parents=True)
            plan.write_text(json.dumps({'old': {}}))
            with patch('asset_pipeline.materials.prepare_materials', side_effect=ValueError('unsupported material')):
                result = runtime.prepare_scene([{'id': 1}], report_progress=False)
                self.assertEqual(result['materialErrors'], ['unsupported material'])
                self.assertEqual(result['materials'], {})
                self.assertEqual(runtime.scene_progress['message'], 'existing scene')
                self.assertEqual(runtime.prepared_geometry, {'existing': True})
                with self.assertRaisesRegex(ValueError, 'unsupported material'):
                    runtime.prepare_scene([{'id': 1}])
