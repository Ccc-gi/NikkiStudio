"""Resolve a scene's material graph in breadth-first batches, preserving exact paths."""
import json
import re
from adapters.package_paths import REFERENCE_ROOTS
from pathlib import Path
from backend.storage import write_json

PATTERNS = {
    'color': ['^DiffusePatternArray$', '^Albedo Tex$', '^Albedo Tex Array$', '^Albedo', 'Base.?Color', '^Layer 01 BC Tex$', '^T_Jewel_D$', '^Base_Tex$', '^BackGround$', 'Diffuse', '^BaseMap$', '^Fabric_Tex$'],
    'normal': ['^NormalArray$', '^Normal Tex$', '^Normal Tex Array$', '^Layer 01 Normal Tex$', 'Normal'],
    'orm': ['^ORMArray$', '(?<![A-Za-z])ORM(?![A-Za-z])', '^Mask Tex$'],
    'palette': ['^DiffuseColorArray$', '^HBC_ColorBlocks$'],
    'topGrass': ['^Top Layer BC Tex$'],
    'topGrassArray': ['^Top Layer Texture Array$'],
    'terrain': ['^Layer 01 Terrain T2DArray$'],
    'terrainSecond': ['^Layer 02 Terrain T2DArray$'],
    'terrainFar': ['^Top Layer Tex$'],
    'foliageColor': ['^Albedo Tex Array$'],
}

MATERIAL_PLAN_VERSION = 8


def material_properties(objects):
    """Recover cooked master defaults by their parameter table, never basename."""
    obj = next((o for o in objects if o.get('Type') in ('MaterialInstanceConstant', 'Material')), {})
    props = dict(obj.get('Properties') or {})
    cached = obj.get('CachedExpressionData') or {}
    names = (cached.get('RuntimeEntries[3]') or {}).get('ParameterInfoSet', [])
    values = cached.get('TextureValues', [])
    defaults = []
    if len(names) == len(values):
        for info, value in zip(names, values):
            # Other master defaults include generic albedo placeholders. Only
            # import known surface-layer defaults in this migration.
            if info.get('Name') not in ('Top Layer Texture Array', 'Top Layer BC Tex'):
                continue
            path = value.get('AssetPathName') if isinstance(value, dict) else None
            if path and path.startswith(REFERENCE_ROOTS):
                defaults.append({'ParameterInfo': info, 'ParameterValue': {'ObjectPath': path}})
    props['TextureParameterValues'] = defaults + props.get('TextureParameterValues', [])
    switch_names = (cached.get('RuntimeEntries[8]') or {}).get('ParameterInfoSet', [])
    switch_values = cached.get('StaticSwitchValues', [])
    switch_defaults = []
    if len(switch_names) == len(switch_values):
        switch_defaults = [{'ParameterInfo': info, 'Value': value, 'bOverride': True}
                           for info, value in zip(switch_names, switch_values)
                           if isinstance(value, bool)]
    static = dict(props.get('StaticParametersRuntime') or {})
    static['StaticSwitchParameters'] = switch_defaults + static.get('StaticSwitchParameters', [])
    props['StaticParametersRuntime'] = static
    return props


def texture_parameter(parameters, patterns):
    # Master materials keep white array placeholders even when the instance
    # supplies a real 2D albedo. Never let that placeholder win over real data.
    matches = [(key, value) for pattern in patterns for key, value in parameters.items()
               if re.search(pattern, key, re.I)]
    real = [(key, value) for key, value in matches
            if value.split('/')[-1].split('.')[0] not in ('T_Base_rgb_Array', 'T_BaseNA_Array')]
    return real[0][1] if real else None


def foliage_material(name):
    lower = name.lower()
    if any(word in lower for word in ('bark', 'trunk')):
        return False
    return any(word in lower for word in ('leaf', 'shrub', 'grass', 'flower', 'hedge', 'tree'))


def albedo_patterns(switches):
    """Texture-array foliage masters sample their 2D albedo only when the array
    switch is off. Instances copied from a template often keep a stale 2D albedo
    (a shared branch texture) while overriding the real leaves through
    "Albedo Tex Array", so the array must win while the switch is on."""
    if switches.get('0)UseAlbedoTextureArray') is True or switches.get('0)UseTextureArray') is True:
        return ['^Albedo Tex Array$', *PATTERNS['color']]
    return PATTERNS['color']


def mesh_material_slots(objects):
    """CUE4Parse serializes skeletal slots outside Properties, unlike static slots."""
    for obj in objects:
        if obj.get('Type') not in ('StaticMesh', 'SkeletalMesh'):
            continue
        props = obj.get('Properties') or {}
        for container, field in ((obj, 'SkeletalMaterials'), (props, 'StaticMaterials'),
                                 (props, 'Materials'), (props, 'SkeletalMaterials')):
            slots = container.get(field)
            if isinstance(slots, list) and slots:
                return slots
    return []


def prepare_materials(runtime, packages, *, overrides=None, plan_directory=None):
    from asset_pipeline.runtime import package_path, glb_document
    plan_directory = plan_directory or runtime.directory / 'materials'
    root = runtime.directory / 'properties'
    assets = runtime.directory / 'assets'
    def current_plan(package):
        file = plan_directory / Path(package).with_suffix('.json')
        try:
            slots = json.loads(file.read_text(encoding='utf-8'))
            return all(desc.get('materialPlanVersion') == MATERIAL_PLAN_VERSION for desc in slots.values())
        except (OSError, ValueError, AttributeError):
            return False
    missing = [p for p in packages if not current_plan(p)]
    if not missing:
        return
    runtime.export(missing, root, 'json')
    slots_by_mesh, material_props = {}, {}
    pending = set()
    for package in missing:
        objects = runtime.read_objects(root, package)
        slots = mesh_material_slots(objects)
        glb = assets / Path(package).with_suffix('.glb')
        names = {m.get('name') for m in glb_document(glb).get('materials', [])} if glb.exists() else set()
        selected = []
        for slot_index, slot in enumerate(slots):
            reference = slot.get('MaterialInterface') or slot.get('Material') or {}
            ref = reference.get('ObjectPath', '')
            name = ref.split('/')[-1].split('.')[0]
            replacements = (overrides or {}).get(package, [])
            if slot_index < len(replacements) and replacements[slot_index]:
                ref = replacements[slot_index]
            if not ref.startswith(REFERENCE_ROOTS):
                continue
            if names and name not in names:
                continue  # only exported LOD's material slots
            target = package_path(ref)
            pending.add(target)
            selected.append((name, target, slot_index))
        slots_by_mesh[package] = selected
    for _ in range(32):
        if not pending:
            break
        batch = sorted(pending - material_props.keys())
        if not batch:
            break
        runtime.export(batch, root, 'json')
        pending = set()
        for package in batch:
            props = material_properties(runtime.read_objects(root, package))
            material_props[package] = props
            parent = (props.get('Parent') or {}).get('ObjectPath', '')
            if parent.startswith(REFERENCE_ROOTS):
                # An instance may be mounted without its parent preset. Keep its
                # local parameters and let the rest of the batch resolve normally.
                target = package_path(parent)
                if target in runtime.by_package:
                    pending.add(target)
    else:
        raise ValueError('Material dependency limit exceeded')
    plans, textures = {}, set()
    for package, slots in slots_by_mesh.items():
        plans[package] = {}
        for name, source, slot_index in slots:
            current, seen, chain = source, set(), []
            unavailable_parent = None
            while current and current not in seen:
                if current not in material_props:
                    unavailable_parent = current
                    break
                seen.add(current)
                props = material_props[current]
                chain.append(props)
                parent = (props.get('Parent') or {}).get('ObjectPath', '')
                current = package_path(parent) if parent.startswith(REFERENCE_ROOTS) else None
            parameters, base, vectors, switches, scalars = {}, {}, {}, {}, {}
            for props in reversed(chain):
                base.update({key: props[key] for key in ('TwoSided', 'BlendMode', 'OpacityMaskClipValue') if key in props})
                base.update(props.get('BasePropertyOverrides', {}))
                for switch in (props.get('StaticParametersRuntime') or {}).get('StaticSwitchParameters', []):
                    if switch.get('bOverride', True):
                        switches[switch.get('ParameterInfo', {}).get('Name', '')] = switch.get('Value')
                for parameter in props.get('VectorParameterValues', []):
                    vectors[parameter.get('ParameterInfo', {}).get('Name', '')] = parameter.get('ParameterValue', {})
                for parameter in props.get('ScalarParameterValues', []):
                    scalars[parameter.get('ParameterInfo', {}).get('Name', '')] = parameter.get('ParameterValue')
                for parameter in props.get('TextureParameterValues', []):
                    path = (parameter.get('ParameterValue') or {}).get('ObjectPath')
                    if path:
                        parameters[parameter.get('ParameterInfo', {}).get('Name', '')] = path
            requested = {}
            inferred = []
            unavailable = []
            # A texture-array foliage master only samples its 2D albedo when the
            # array switch is off, so follow the switch when picking the albedo.
            patterns = {**PATTERNS, 'color': albedo_patterns(switches)}
            for field, field_patterns in patterns.items():
                if field == 'foliageColor' and not foliage_material(name):
                    continue
                if field in ('topGrass', 'topGrassArray') and any(
                        switches.get(key) is False for key in ('Use Top Projection Layer', 'Use TopLayer')):
                    continue
                if field == 'terrainSecond' and switches.get('Use Layer 02') is not True:
                    continue
                ref = texture_parameter(parameters, field_patterns)
                if field == 'terrainSecond' and ref and 'grass' not in ref.lower():
                    continue
                if ref and ref.startswith(REFERENCE_ROOTS):
                    target = package_path(ref)
                    if target in runtime.by_package:
                        requested[field] = target
                    else:
                        unavailable.append(target)
            # Current game has null texture parameters on some materials. Accept
            # only a present exact local material stem, never a global basename.
            stem = Path(source).stem.replace('MI_', 'T_', 1)
            for field, suffix in [('color', '_D'), ('normal', '_N'), ('orm', '_ORM'), ('palette', '_Array')]:
                local = (Path(source).parent / (stem + suffix + '.uasset')).as_posix()
                if field not in requested and local in runtime.by_package:
                    requested[field] = local
                    inferred.append(field)
            if 'color' in requested:
                color = Path(requested['color'])
                paired = re.sub(r'(_D_Array|_D|_Array)$', '', color.stem)
                for field, suffix in [('normal', '_N'), ('orm', '_ORM')]:
                    local = (color.parent / (paired + suffix + '.uasset')).as_posix()
                    if field not in requested and local in runtime.by_package:
                        requested[field] = local
                        inferred.append(field)
            plans[package][name] = {'source': source, 'requested': requested, 'base': base, 'inferred': inferred,
                                   'unavailable': unavailable, 'unavailableParent': unavailable_parent,
                                   'vectors': vectors, 'scalars': scalars, 'chain': list(seen), 'slotIndex': slot_index}
            textures.update(requested.values())
    if textures:
        runtime.export(sorted(textures), assets, 'ktx2')
    if not runtime.current(force=True):
        raise ValueError('Game updated during material conversion')
    def variants(package):
        found = {}
        for ext in ('.png', '.ktx2'):
            file = assets / Path(package).with_suffix(ext)
            if file.exists():
                found['0'] = '/asset/' + runtime.version + '/' + file.relative_to(assets).as_posix()
            for layer in file.parent.glob(file.stem + '_LAYER*' + ext):
                index = layer.stem.removeprefix(file.stem + '_LAYER')
                if index.isdigit():
                    found[index] = '/asset/' + runtime.version + '/' + layer.relative_to(assets).as_posix()
        return found
    for package, slots in plans.items():
        result = {}
        for name, plan in slots.items():
            tables = {field: variants(target) for field, target in plan['requested'].items()}
            terrain = tables.pop('terrain', {})
            top_grass = tables.pop('topGrassArray', {})
            second_grass = tables.pop('terrainSecond', {})
            if not top_grass:
                top_grass = second_grass
            # UE packs the top-layer albedo, normal and OR(H) into a Texture2DArray.
            # Keep it separate from Layer 01: it overlays the rock, not replaces it.
            if '0' in top_grass:
                tables.setdefault('topGrass', {'0': top_grass['0']})
            if terrain:
                for index, field in enumerate(('color', 'normal', 'orm')):
                    if str(index) in terrain:
                        tables.setdefault(field, {'0': terrain[str(index)]})
            base = plan['base']
            scalars = plan['scalars']
            urls = {field: table['0'] for field, table in tables.items() if '0' in table and field != 'palette'}
            foliage = foliage_material(name)
            chain = ' '.join(plan['chain']).lower()
            effect = 'water' if 'water' in chain else 'glass' if any(s in chain for s in ('glass', 'translusent', 'translucent', 'jewel', 'mirror')) else None
            tint = next((plan['vectors'][key] for key in ('AlbedoColorTint', 'Jewel_D_Tint', 'Tint Color', 'WaterBaseColor', 'BaseColor', 'Layer 01 Albedo Tint') if key in plan['vectors']), None)
            grass_tint = plan['vectors'].get('Top Layer TintColor')
            result[name] = {'name': name, **urls, 'variants': tables, 'source': plan['source'], 'foliage': foliage,
                            'materialPlanVersion': MATERIAL_PLAN_VERSION,
                            'topGrassTint': [grass_tint[c] for c in ('R', 'G', 'B')] if grass_tint else None,
                            'slotIndex': plan['slotIndex'],
                            'unavailableTextures': plan['unavailable'],
                            'effect': effect, 'tint': [tint[c] for c in ('R', 'G', 'B')] if tint else None,
                            'layeredTerrain': bool(terrain),
                            'uvRepeat': scalars.get('Layer 01 Tiling', 1) if terrain else 1,
                            'normalIntensity': scalars.get('Layer 01 Normal Intensity', .5) if terrain else .7,
                            'terrainFarScale': scalars.get('Top Layer UV Tiling', .001) * 100,
                            'terrainFadeDistance': scalars.get('Fade Distance', 6000) / 100,
                            'terrainFadeLength': scalars.get('Fade Length', 500) / 100,
                            'roughness': .8, 'twoSided': base.get('TwoSided', False) or foliage,
                            'masked': 'Masked' in base.get('BlendMode', '') or foliage,
                            'alphaTest': base.get('OpacityMaskClipValue', .3333),
                            # Terrain's surface array is not a metallic material.
                            # Consume AO/roughness only; do not interpret its third
                            # packed channel as metallic as we did for glTF ORM.
                            'ormLayout': 'OR' if terrain or 'ORH' in urls.get('orm', '') else 'ORM' if 'ORM' in urls.get('orm', '') else 'unknown',
                            'inferredLocalTexture': bool(plan['inferred'])}
            if plan['unavailableParent']:
                result[name]['unavailableParent'] = plan['unavailableParent']
        write_json(plan_directory / Path(package).with_suffix('.json'), result)
