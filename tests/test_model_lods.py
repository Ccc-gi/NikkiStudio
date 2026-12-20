import json
import struct
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from asset_pipeline.model_lods import describe


def model(triangles):
    data = json.dumps({'scenes': [{}], 'meshes': [{'primitives': [{'indices': 0}]}],
                       'accessors': [{'count': triangles * 3}]}).encode()
    data += b' ' * (-len(data) % 4)
    return struct.pack('<5I', 0x46546C67, 2, 20 + len(data), len(data), 0x4E4F534A) + data


class ModelLodsTest(unittest.TestCase):
    def test_optional_native_exports_cache_and_base_preservation(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            relative = 'X6Game/Content/Models/Shrub.glb'
            base = root / 'assets' / relative
            base.parent.mkdir(parents=True)
            original = model(100)
            base.write_bytes(original)
            executable = root / 'worker.exe'
            executable.write_bytes(b'synthetic worker')
            runtime = SimpleNamespace(directory=root, version='v1', _lod_guard=threading.Lock(), _lod_worker=None,
                                      config={}, storage=SimpleNamespace(cache=root),
                                      asset_url=lambda p: '/asset/v1/' + relative,
                                      select=lambda p: {'package': relative.replace('.glb', '.uasset')},
                                      current=lambda **_: True)
            calls = []
            class Worker:
                info = {'nativeLods': True}
                def __init__(self, *args): pass
                def export(self, packages, output, fmt):
                    calls.append(fmt)
                    for index, count in [(1, 50), (2, 60), (3, 10)]:
                        path = output / Path(relative).with_name(f'Shrub_LOD{index}.glb')
                        path.parent.mkdir(parents=True, exist_ok=True)
                        path.write_bytes(model(count))
                    return {}
            self.assertFalse(describe(runtime, relative, None)['supported'])
            with patch('asset_pipeline.model_lods.ParserWorker', Worker):
                result = describe(runtime, relative, executable)
                self.assertEqual([row['triangles'] for row in result['levels']], [50, 10])
                self.assertTrue(all(row['path'].startswith('/asset/v1/native-lods-v1/') for row in result['levels']))
                self.assertEqual(describe(runtime, relative, executable), result)
            self.assertEqual(calls, ['lods'])
            self.assertEqual(base.read_bytes(), original)
            with self.assertRaises(ValueError): describe(runtime, '../outside.glb', executable)
            with self.assertRaises(FileNotFoundError): describe(runtime, 'X6Game/Content/Unknown.glb', executable)
            runtime._lod_worker = SimpleNamespace(info={'nativeLods': False})
            executable.write_bytes(b'old worker signature')
            self.assertFalse(describe(runtime, relative, executable)['supported'])

    def test_changed_game_does_not_publish(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            relative = 'X6Game/Content/Shrub.glb'
            base = root / 'assets' / relative
            base.parent.mkdir(parents=True)
            base.write_bytes(model(100))
            executable = root / 'worker.exe'
            executable.write_bytes(b'worker')
            worker = SimpleNamespace(info={'nativeLods': True}, export=lambda *_: {})
            runtime = SimpleNamespace(directory=root, version='v1', _lod_guard=threading.Lock(), _lod_worker=worker,
                                      asset_url=lambda _: '/asset/v1/' + relative,
                                      select=lambda _: {'package': relative.replace('.glb', '.uasset')},
                                      current=lambda **_: False)
            with self.assertRaises(ValueError): describe(runtime, relative, executable)
            self.assertFalse(list((root / 'assets').rglob('*.lods.json')))
