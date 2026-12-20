import json
import os
import struct
import tempfile
import threading
import unittest
from collections import OrderedDict
from pathlib import Path
from unittest.mock import patch

from asset_pipeline.runtime import Runtime, glb_document


def write_glb(path, count, images=None):
    document = {'meshes': [{'primitives': [{} for _ in range(count)]}],
                'accessors': [{}], 'scenes': [{}]}
    if images is not None:
        document['images'] = images
    data = json.dumps(document).encode('utf-8')
    data += b' ' * (-len(data) % 4)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(struct.pack('<5I', 0x46546C67, 2, 20 + len(data), len(data), 0x4E4F534A) + data)


class DyeSlotCacheTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.runtime = Runtime.__new__(Runtime)
        self.runtime.directory = Path(self.temp.name)
        self.runtime._dye_slot_guard = threading.Lock()
        self.runtime._dye_slot_cache = OrderedDict()
        self.runtime.dye_configs = {'a': {'0': {'1': {'packedVariants': [25, 51, 77]}}}}
        self.runtime.mapping = {
            'a': {'components': [{'package': 'same.uasset'}, {'package': 'other.uasset'}, {'package': 'same.uasset'}]},
            'b': {'components': [{'package': 'same.uasset'}]},
        }
        self.same = self.runtime.directory / 'assets/same.glb'
        self.other = self.runtime.directory / 'assets/other.glb'
        write_glb(self.same, 2)
        write_glb(self.other, 1)

    def test_reuses_counts_and_invalidates_changed_file(self):
        with patch('asset_pipeline.runtime.glb_document', wraps=glb_document) as read:
            first = self.runtime.dye_manifest()
            self.assertEqual(first['parts'], {'a': [{'offset': 0, 'count': 2}, {'offset': 2, 'count': 1}, {'offset': 3, 'count': 2}], 'b': [{'offset': 0, 'count': 2}]})
            self.assertEqual(self.runtime.dye_manifest(), first)
            self.assertEqual(read.call_count, 2)
            self.assertEqual(first['configs']['a']['0']['1']['cfg'], [[0, 1, 0], [2, 2, 1], [3, 3, 2]])
            old = self.same.stat().st_mtime_ns
            write_glb(self.same, 3)
            os.utime(self.same, ns=(old + 1_000_000, old + 1_000_000))
            updated = self.runtime.dye_manifest()
            self.assertEqual(updated['parts']['a'], [{'offset': 0, 'count': 3}, {'offset': 3, 'count': 1}, {'offset': 4, 'count': 3}])
            self.assertEqual(read.call_count, 3)
            self.assertEqual(updated['configs']['a']['0']['1']['cfg'], [[0, 1, 0], [3, 2, 1], [4, 3, 2]])

    def test_errors_are_not_cached_and_external_images_are_revalidated(self):
        self.same.write_bytes(b'invalid')
        self.assertEqual(self.runtime.dye_manifest()['parts']['b'][0]['count'], 0)
        write_glb(self.same, 2, [{'uri': 'texture.png'}])
        image = self.same.parent / 'texture.png'
        image.write_bytes(b'x')
        self.assertEqual(self.runtime.dye_manifest()['parts']['b'][0]['count'], 2)
        image.unlink()
        self.assertEqual(self.runtime.dye_manifest()['parts']['b'][0]['count'], 0)

    def test_cache_is_bounded(self):
        for i in range(1030):
            path = self.runtime.directory / f'{i}.glb'
            write_glb(path, 1)
            self.runtime.dye_slot_count(path)
        self.assertLessEqual(len(self.runtime._dye_slot_cache), 1024)


if __name__ == '__main__':
    unittest.main()
