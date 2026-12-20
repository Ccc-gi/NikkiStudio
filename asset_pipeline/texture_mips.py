"""Build cached KTX2 views using the original BC mip payloads, without decoding."""
import hashlib
import os
import struct
import tempfile
from pathlib import Path

_MAGIC = b'\xabKTX 20\xbb\r\n\x1a\n'
_BLOCK_BYTES = {133: 8, 137: 16, 139: 8, 141: 16, 145: 16}
_LIMITS = {512, 1024}


def texture_mips(source, cache_dir, max_size):
    """Return a reduced KTX2 cache path, or the unmodified source if unsupported."""
    if max_size not in _LIMITS:
        raise ValueError('Invalid texture mip size')
    source = Path(source)
    try:
        stat = source.stat()
        identity = f'{source.resolve()}\0{stat.st_size}\0{stat.st_mtime_ns}\0{max_size}'
        key = hashlib.sha256(identity.encode('utf-8')).hexdigest()
        destination = Path(cache_dir) / f'{key}.ktx2'
        if destination.is_file():
            return destination
        with source.open('rb') as original:
            header = original.read(80)
            if len(header) != 80 or header[:12] != _MAGIC:
                return source
            fields = list(struct.unpack('<9I4I2Q', header[12:]))
            vk, type_size, width, height, depth, layers, faces, count, compression, dfd_offset, dfd_size, kvd_offset, kvd_size, sgd_offset, sgd_size = fields
            block = _BLOCK_BYTES.get(vk)
            if (not block or type_size != 1 or not width or not height or depth or layers or faces != 1
                    or count < 2 or count > 32 or compression or kvd_offset or kvd_size or sgd_offset or sgd_size
                    or dfd_size != 44 or dfd_offset != 80 + count * 24
                    or dfd_offset + dfd_size > stat.st_size):
                return source
            index_data = original.read(count * 24)
            if len(index_data) != count * 24:
                return source
            entries = [struct.unpack_from('<QQQ', index_data, i * 24) for i in range(count)]
            ranges = []
            for i, (offset, size, unpacked) in enumerate(entries):
                w, h = max(1, width >> i), max(1, height >> i)
                expected = ((w + 3) // 4) * ((h + 3) // 4) * block
                if (size != expected or unpacked != size or offset % block
                        or offset < dfd_offset + dfd_size or offset + size > stat.st_size):
                    return source
                ranges.append((offset, offset + size))
            ranges.sort()
            if any(a[1] > b[0] for a, b in zip(ranges, ranges[1:])):
                return source
            first = 0
            while first < count - 1 and max(max(1, width >> first), max(1, height >> first)) > max_size:
                first += 1
            if not first or max(max(1, width >> first), max(1, height >> first)) > max_size:
                return source
            original.seek(dfd_offset)
            dfd = original.read(dfd_size)
            if len(dfd) != dfd_size:
                return source
            retained = entries[first:]
            fields[2], fields[3] = max(1, width >> first), max(1, height >> first)
            fields[7] = len(retained)
            fields[9] = 80 + len(retained) * 24
            align = lambda value: (value + block - 1) // block * block
            end = align(fields[9] + dfd_size)
            offsets = [0] * len(retained)
            for i in range(len(retained) - 1, -1, -1):
                offsets[i] = end
                end = align(end + retained[i][1])
            destination.parent.mkdir(parents=True, exist_ok=True)
            temporary = None
            try:
                with tempfile.NamedTemporaryFile(dir=destination.parent, prefix='.mip-', suffix='.partial', delete=False) as output:
                    temporary = Path(output.name)
                    output.write(_MAGIC + struct.pack('<9I4I2Q', *fields))
                    for offset, (_, size, unpacked) in zip(offsets, retained):
                        output.write(struct.pack('<QQQ', offset, size, unpacked))
                    output.write(dfd)
                    for i in range(len(retained) - 1, -1, -1):
                        output.write(b'\0' * (offsets[i] - output.tell()))
                        original.seek(retained[i][0])
                        remaining = retained[i][1]
                        while remaining:
                            data = original.read(min(remaining, 1024 * 1024))
                            if not data:
                                return source
                            output.write(data)
                            remaining -= len(data)
                latest = source.stat()
                if (latest.st_size, latest.st_mtime_ns) != (stat.st_size, stat.st_mtime_ns):
                    return source
                try:
                    os.replace(temporary, destination)
                except OSError:
                    # On Windows another request may have published and opened
                    # the same cache file while this request was building it.
                    if destination.is_file():
                        return destination
                    raise
                temporary = None
                return destination
            finally:
                if temporary is not None:
                    temporary.unlink(missing_ok=True)
    except OSError:
        # Cache errors must not break texture loading; the original remains usable.
        return source
