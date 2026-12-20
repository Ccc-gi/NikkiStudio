"""Resolve instanced home plants from their HISMInfo data assets.

A few home items have no mesh component in their PaperBin blueprint. Their
blueprint instead points at ``DA_HISMInfo_<item>``, which holds one mesh and
the transforms of every instanced copy. The editor renders such an item as one
model component per instance so the existing placement path can be kept.
"""
from adapters.package_paths import REFERENCE_ROOTS
from pathlib import Path


def _package(key):
    """Extract a /Game package from a serialized static-mesh reference."""
    if not isinstance(key, str):
        return None
    text = key.strip()
    if "'" in text:
        text = text.split("'", 2)[1]
    if not text.startswith(REFERENCE_ROOTS):
        return None
    return text.rsplit('.', 1)[0]


def _vector(value, identity=0.0):
    value = value or {}
    return [float(value.get(axis, identity)) for axis in ('X', 'Y', 'Z')]


def _position(value):
    return _vector(value)


def _scale(value):
    return _vector(value, 1.0)


def _rotation(value):
    value = value or {}
    return [float(value.get(axis, default)) for axis, default in
            (('X', 0.0), ('Y', 0.0), ('Z', 0.0), ('W', 1.0))]


def _prefixed(container, prefix):
    for key, value in (container or {}).items():
        if key.startswith(prefix):
            return value
    return None


def _combine(relative, instance):
    """Compose the component-relative transform with one instance transform."""
    if not relative:
        return {'translation': _position(instance.get('Translation')),
                'quaternion': _rotation(instance.get('Rotation')),
                'scale': _scale(instance.get('Scale3D'))}
    rt = _position(relative.get('Translation'))
    rq = _rotation(relative.get('Rotation'))
    rs = _scale(relative.get('Scale3D'))
    position = _position(instance.get('Translation'))
    rotation = _rotation(instance.get('Rotation'))
    scale = _scale(instance.get('Scale3D'))
    x, y, z, w = rq
    tx, ty, tz = position
    # Rotate the instance translation by the component rotation.
    rx = (1 - 2 * (y * y + z * z)) * tx + 2 * (x * y - z * w) * ty + 2 * (x * z + y * w) * tz
    ry = 2 * (x * y + z * w) * tx + (1 - 2 * (x * x + z * z)) * ty + 2 * (y * z - x * w) * tz
    rz = 2 * (x * z - y * w) * tx + 2 * (y * z + x * w) * ty + (1 - 2 * (x * x + y * y)) * tz
    ix, iy, iz, iw = rotation
    composed = [w * ix + x * iw + y * iz - z * iy,
                w * iy - x * iz + y * iw + z * ix,
                w * iz + x * iy - y * ix + z * iw,
                w * iw - x * ix - y * iy - z * iz]
    return {'translation': [rt[0] + rs[0] * rx, rt[1] + rs[1] * ry, rt[2] + rs[2] * rz],
            'quaternion': composed,
            'scale': [rs[0] * scale[0], rs[1] * scale[1], rs[2] * scale[2]]}


def parse(objects):
    """Return mesh packages with per-instance local transforms, in asset order."""
    components = []
    for obj in objects or []:
        for entry in (obj.get('Properties') or {}).get('HISMInfoMap') or []:
            package = _package(entry.get('Key'))
            if not package:
                continue
            value = entry.get('Value') or {}
            transforms = _prefixed(value, 'InstanceTransforms_') or []
            if not transforms:
                continue
            relative = _prefixed(value, 'CompRelativeTransform_')
            stem = Path(package).name
            for index, transform in enumerate(transforms):
                local = _combine(relative, transform)
                components.append({'package': package, 'component_name': f'{stem}_{index}', **local})
    return components
