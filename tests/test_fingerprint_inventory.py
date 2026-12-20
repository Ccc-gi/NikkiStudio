import fnmatch
import tempfile
import unittest
from pathlib import Path

from asset_pipeline.iostore import archives, fingerprint
from backend.storage import digest


class FingerprintInventoryTests(unittest.TestCase):
    def test_partition_prefixes_and_globs_keep_the_existing_snapshot(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            pak = root / 'X6Game/Content/Paks'
            pak.mkdir(parents=True)
            for name in ('Pack.utoc', 'Pack_1.utoc', 'Pack[1].utoc', 'Pack.ucas',
                         'Pack_1_s1.ucas', 'PACK_2.pak', 'Pack1.ucas', 'Other.ucas'):
                (pak / name).write_bytes(name.encode())
            config = {'gameRoot': str(root)}
            for key in ('parser', 'keysFile', 'usmapFile'):
                path = root / key
                path.write_bytes(b'synthetic input')
                config[key] = str(path)
            expected = []
            for toc in archives(root):
                names = [p.name for p in sorted(toc.parent.iterdir())
                         if p.suffix.lower() in {'.ucas', '.pak'}]
                parts = []
                for name in fnmatch.filter(names, toc.stem + '*'):
                    stat = (toc.parent / name).stat()
                    parts.append([name, stat.st_size, stat.st_mtime_ns])
                expected.append({'path': toc.relative_to(root).as_posix(),
                                 'tocHash': digest(toc), 'parts': parts})
            version, inputs = fingerprint(config)
            self.assertEqual(inputs['archives'], expected)
            self.assertEqual(fingerprint(config)[0], version)
            (pak / 'Pack_s2.ucas').write_bytes(b'new partition')
            updated = fingerprint(config)[0]
            self.assertNotEqual(updated, version)
            (pak / 'Pack.utoc').write_bytes(b'replaced toc')
            self.assertNotEqual(fingerprint(config)[0], updated)
