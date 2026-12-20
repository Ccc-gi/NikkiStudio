"""Package roots observed in the base game and the home GameFeature plugin."""
from pathlib import PurePosixPath

REFERENCE_ROOTS = ('/Game/', '/GF_FG_NikkiHome/', '/GF_3_X/')
CONTENT_ROOTS = ('X6Game/Content/', 'X6Game/Plugins/GameFeatures/GF_FG_NikkiHome/Content/',
                 'X6Game/Plugins/GameFeatures/GF_3_X/Content/')


def package_path(package):
    if ".." in PurePosixPath(package).parts:
        raise ValueError("Invalid resource path")
    for reference, content in zip(REFERENCE_ROOTS, CONTENT_ROOTS):
        if package.startswith(reference):
            package = content + package.removeprefix(reference).split('.', 1)[0] + '.uasset'
            break
    path = PurePosixPath(package)
    if (path.is_absolute() or '..' in path.parts or ':' in package or '\\' in package
            or not package.startswith(CONTENT_ROOTS)):
        raise ValueError('Invalid resource path')
    return path.as_posix()


def home_package(runtime, package):
    """Select the installed home resource across the GameFeature migration."""
    relative = package.removeprefix(CONTENT_ROOTS[0]).removeprefix('UI/SysHome/')
    migrated = CONTENT_ROOTS[1] + relative
    if migrated in runtime.by_package:
        return migrated
    if package.endswith('.umap') and any(key.startswith(CONTENT_ROOTS[1].casefold())
                                         for key in runtime.by_package):
        return migrated
    return package
