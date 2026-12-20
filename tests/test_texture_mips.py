import concurrent.futures
import struct
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from urllib.error import HTTPError
from urllib.request import urlopen

from asset_pipeline.texture_mips import texture_mips
from backend.server import handler_for

MAGIC = b'\xabKTX 20\xbb\r\n\x1a\n'


def fixture(path, levels=12):
    width, height, block = 2048, 1024, 8
    dfd_offset = 80 + 24 * levels
    offset = (dfd_offset + 44 + block - 1) // block * block
    entries = [None] * levels
    for i in reversed(range(levels)):
        size = ((max(1, width >> i) + 3) // 4) * ((max(1, height >> i) + 3) // 4) * block
        entries[i] = (offset, size, size)
        offset = (offset + size + block - 1) // block * block
    data = bytearray(offset)
    data[:80] = MAGIC + struct.pack('<9I4I2Q', 133, 1, width, height, 0, 0, 1, levels, 0, dfd_offset, 44, 0, 0, 0, 0)
    for i, entry in enumerate(entries):
        struct.pack_into('<QQQ', data, 80 + i * 24, *entry)
        start, size, _ = entry
        data[start:start + size] = bytes([i + 1]) * size
    data[dfd_offset:dfd_offset + 44] = bytes(range(44))
    path.write_bytes(data)
    return bytes(data)


def parsed(data):
    fields = struct.unpack('<9I4I2Q', data[12:80])
    entries = [struct.unpack_from('<QQQ', data, 80 + i * 24) for i in range(fields[7])]
    return fields, entries


class TextureMipsTests(unittest.TestCase):
    def test_payload_layout_cache_and_concurrency(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / '原图.ktx2'
            original = fixture(source)
            with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
                paths = list(pool.map(lambda _: texture_mips(source, root / 'cache', 512), range(24)))
            self.assertEqual(len(set(paths)), 1)
            result = paths[0].read_bytes()
            old, old_entries = parsed(original)
            new, entries = parsed(result)
            self.assertEqual((new[2], new[3], new[7]), (512, 256, 10))
            self.assertEqual(result[new[9]:new[9] + new[10]], original[old[9]:old[9] + old[10]])
            for (offset, size, unpacked), (old_offset, old_size, _) in zip(entries, old_entries[2:]):
                self.assertEqual(offset % 8, 0)
                self.assertEqual((size, unpacked), (old_size, old_size))
                self.assertEqual(result[offset:offset + size], original[old_offset:old_offset + old_size])
            self.assertEqual(source.read_bytes(), original)
            self.assertEqual(texture_mips(source, root / 'cache', 512), paths[0])
            self.assertEqual(list((root / 'cache').glob('*.partial')), [])
            self.assertEqual(parsed(texture_mips(source, root / 'cache', 1024).read_bytes())[0][2:4], (1024, 512))
            self.assertLess(len(result), len(original))
            with self.assertRaises(ValueError):
                texture_mips(source, root / 'cache', 256)
            source.write_bytes(original[:40])
            self.assertEqual(texture_mips(source, root / 'cache', 512), source)

    def test_unsupported_and_single_level_fall_back(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            source = root / 'x.ktx2'
            data = bytearray(fixture(source))
            struct.pack_into('<I', data, 12, 999)
            source.write_bytes(data)
            self.assertEqual(texture_mips(source, root / 'cache', 512), source)
            data = bytearray(fixture(source))
            struct.pack_into('<Q', data, 80, 0)  # Invalid level offset.
            source.write_bytes(data)
            self.assertEqual(texture_mips(source, root / 'cache', 512), source)
            fixture(source, 1)
            self.assertEqual(texture_mips(source, root / 'cache', 512), source)

    def test_http_validation_and_fallback(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            assets = root / 'assets'
            assets.mkdir()
            original = fixture(assets / 'x.ktx2')
            class Runtime:
                version = 'a' * 64
                directory = root
                def current(self): return True
                def asset(self, relative):
                    p = Path(relative)
                    if p.is_absolute() or '..' in p.parts or ':' in relative:
                        raise ValueError('Invalid asset path')
                    return assets / p
            app = SimpleNamespace(runtime=Runtime())
            server = ThreadingHTTPServer(('127.0.0.1', 0), handler_for(app))
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base = f'http://127.0.0.1:{server.server_port}/api/texture-mips/'
            try:
                with urlopen(base + '512/' + Runtime.version + '/x.ktx2') as response:
                    self.assertEqual(parsed(response.read())[0][2], 512)
                for route, status in [('256/' + Runtime.version + '/x.ktx2', 400),
                                      ('512/' + Runtime.version + '/%2e%2e/x.ktx2', 400),
                                      ('512/wrong/x.ktx2', 409)]:
                    with self.assertRaises(HTTPError) as error:
                        urlopen(base + route)
                    self.assertEqual(error.exception.code, status)
                    error.exception.close()
                self.assertEqual((assets / 'x.ktx2').read_bytes(), original)
                unsupported = bytearray(original)
                struct.pack_into('<I', unsupported, 12, 999)
                (assets / 'unsupported.ktx2').write_bytes(unsupported)
                with urlopen(base + '512/' + Runtime.version + '/unsupported.ktx2') as response:
                    self.assertEqual(response.read(), unsupported)
            finally:
                server.shutdown()
                server.server_close()
                thread.join()


if __name__ == '__main__':
    unittest.main()
