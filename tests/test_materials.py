import unittest
import json
import tempfile
from pathlib import Path
from types import SimpleNamespace
from asset_pipeline.materials import albedo_patterns, mesh_material_slots, texture_parameter, PATTERNS, foliage_material


class MaterialSlotsTest(unittest.TestCase):
    def test_cooked_top_layer_defaults_and_explicit_override(self):
        from asset_pipeline.materials import material_properties
        cached={'RuntimeEntries[3]':{'ParameterInfoSet':[{'Name':'Top Layer Texture Array'}]},
                'TextureValues':[{'AssetPathName':'/Game/Grass.Grass'}]}
        obj={'Type':'Material','Properties':{},'CachedExpressionData':cached}
        props=material_properties([obj])
        self.assertEqual(props['TextureParameterValues'][0]['ParameterValue']['ObjectPath'],'/Game/Grass.Grass')
        obj['Properties']['TextureParameterValues']=[{'ParameterInfo':{'Name':'Top Layer Texture Array'},'ParameterValue':{'ObjectPath':'/Game/Other.0'}}]
        props=material_properties([obj])
        merged={p['ParameterInfo']['Name']:p['ParameterValue']['ObjectPath'] for p in props['TextureParameterValues']}
        self.assertEqual(merged['Top Layer Texture Array'],'/Game/Other.0')
        cached['TextureValues']=[]
        self.assertEqual(len(material_properties([obj])['TextureParameterValues']),1)

    def test_grass_array_upgrades_old_plan_without_replacing_rock(self):
        from asset_pipeline.materials import prepare_materials
        mesh='X6Game/Content/Mesh.uasset'
        material='X6Game/Content/MI_Rock.uasset'
        rock='X6Game/Content/T_Rock.uasset'
        grass='X6Game/Content/T_Grass.uasset'
        def parameter(name, ref):
            return {'ParameterInfo': {'Name': name}, 'ParameterValue': {'ObjectPath': ref}}
        objects={mesh:[{'Type':'StaticMesh','Properties':{'StaticMaterials':[
            {'MaterialInterface':{'ObjectPath':'/Game/MI_Rock.0'}}]}}],
            material:[{'Type':'MaterialInstanceConstant','Properties':{
                'TextureParameterValues':[parameter('Layer 01 BC Tex','/Game/T_Rock.0'),
                                          parameter('Top Layer Texture Array','/Game/T_Grass.0')],
                'VectorParameterValues':[{'ParameterInfo':{'Name':'Top Layer TintColor'},
                                          'ParameterValue':{'R':1.1,'G':1.2,'B':1.0}}]}}]}
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            plan=root/'materials'/Path(mesh).with_suffix('.json')
            plan.parent.mkdir(parents=True)
            plan.write_text(json.dumps({'MI_Rock':{'color':'old-rock'}}),encoding='utf-8')
            calls=[]
            def export(packages, output, fmt):
                calls.append((packages,fmt))
                if fmt=='ktx2':
                    for package in packages:
                        file=output/Path(package).with_suffix('.ktx2');file.parent.mkdir(parents=True,exist_ok=True)
                        if package==grass:
                            for layer in range(3):file.with_name(file.stem+f'_LAYER{layer}.ktx2').write_bytes(b'test')
                        else:file.write_bytes(b'test')
            runtime=SimpleNamespace(directory=root,version='version',by_package={rock:{},grass:{}},
                                    export=export,read_objects=lambda output,package:objects.get(package,[]),current=lambda **kw:True)
            prepare_materials(runtime,[mesh])
            desc=json.loads(plan.read_text(encoding='utf-8'))['MI_Rock']
            self.assertTrue(desc['color'].endswith('/T_Rock.ktx2'))
            self.assertTrue(desc['topGrass'].endswith('/T_Grass_LAYER0.ktx2'))
            self.assertEqual(desc['topGrassTint'],[1.1,1.2,1.0])
            self.assertNotIn('normal',desc)  # Top normal must not replace rock normal.
            self.assertEqual(desc['materialPlanVersion'],8)
            count=len(calls);prepare_materials(runtime,[mesh]);self.assertEqual(len(calls),count)
            # A stored grass texture alone does not enable the master layer.
            objects[material][0]['CachedExpressionData']={
                'RuntimeEntries[8]':{'ParameterInfoSet':[{'Name':'Use TopLayer'}]},
                'StaticSwitchValues':[False]}
            plan.write_text(json.dumps({'MI_Rock':{'materialPlanVersion':0}}),encoding='utf-8')
            prepare_materials(runtime,[mesh])
            self.assertNotIn('topGrass',json.loads(plan.read_text(encoding='utf-8'))['MI_Rock'])
            # An instance's explicit enable overrides the master's false default.
            objects[material][0]['Properties']['StaticParametersRuntime']={'StaticSwitchParameters':[
                {'ParameterInfo':{'Name':'Use TopLayer'},'Value':True,'bOverride':True}]}
            plan.write_text(json.dumps({'MI_Rock':{'materialPlanVersion':0}}),encoding='utf-8')
            prepare_materials(runtime,[mesh])
            self.assertIn('topGrass',json.loads(plan.read_text(encoding='utf-8'))['MI_Rock'])
            # The same resolver must handle the shared grass-slope material,
            # including UV density and a nonmetallic packed surface array.
            props=objects[material][0]['Properties']
            props['TextureParameterValues']=[parameter('Layer 01 Terrain T2DArray','/Game/T_Grass.0')]
            props['ScalarParameterValues']=[{'ParameterInfo':{'Name':'Layer 01 Tiling'},'ParameterValue':10.0},
                                            {'ParameterInfo':{'Name':'Layer 01 Normal Intensity'},'ParameterValue':0.5}]
            plan.write_text(json.dumps({'MI_Rock':{'materialPlanVersion':0}}),encoding='utf-8')
            prepare_materials(runtime,[mesh])
            slope=json.loads(plan.read_text(encoding='utf-8'))['MI_Rock']
            self.assertTrue(slope['color'].endswith('T_Grass_LAYER0.ktx2'))
            self.assertTrue(slope['normal'].endswith('T_Grass_LAYER1.ktx2'))
            self.assertEqual((slope['ormLayout'],slope['uvRepeat'],slope['normalIntensity']),('OR',10.0,0.5))

    def test_missing_preset_preserves_child_and_other_materials_in_batch(self):
        from adapters.package_paths import package_path
        from asset_pipeline.materials import prepare_materials

        mesh, child, sibling, parent, missing, normal = map(package_path, (
            '/Game/Mesh', '/Game/MI_Stone', '/Game/MI_Wood', '/Game/MI_Base',
            '/GF_FG_NikkiHome/Assets/NHMaterial/Preset/MI_Crystal_Home_01', '/Game/Stone_N'))
        objects = {
            mesh: [{'Type': 'StaticMesh', 'Properties': {'StaticMaterials': [
                {'MaterialInterface': {'ObjectPath': '/Game/MI_Stone.0'}},
                {'MaterialInterface': {'ObjectPath': '/Game/MI_Wood.0'}}]}}],
            child: [{'Type': 'MaterialInstanceConstant', 'Properties': {
                'Parent': {'ObjectPath': '/GF_FG_NikkiHome/Assets/NHMaterial/Preset/MI_Crystal_Home_01.0'},
                'TextureParameterValues': [{'ParameterInfo': {'Name': 'T Main Normal'},
                                            'ParameterValue': {'ObjectPath': '/Game/Stone_N.0'}}]}}],
            sibling: [{'Type': 'MaterialInstanceConstant', 'Properties': {
                'Parent': {'ObjectPath': '/Game/MI_Base.0'}}}],
            parent: [{'Type': 'Material', 'Properties': {'TwoSided': True}}],
        }
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            def export(packages, output, fmt):
                self.assertNotIn(missing, packages)
                if fmt == 'ktx2':
                    self.assertEqual(packages, [normal])
                    target = output / Path(normal).with_suffix('.ktx2')
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(b'test')
            runtime = SimpleNamespace(directory=root, version='v', by_package=set(objects) | {normal},
                                      export=export, read_objects=lambda _, p: objects[p], current=lambda **_: True)
            prepare_materials(runtime, [mesh])
            slots = json.loads((root / 'materials' / Path(mesh).with_suffix('.json')).read_bytes())
            self.assertEqual(slots['MI_Stone']['unavailableParent'], missing)
            self.assertTrue(slots['MI_Stone']['normal'].endswith('/Stone_N.ktx2'))
            self.assertEqual(slots['MI_Stone']['slotIndex'], 0)
            self.assertNotIn('unavailableParent', slots['MI_Wood'])
            self.assertTrue(slots['MI_Wood']['twoSided'])
            self.assertEqual(slots['MI_Wood']['slotIndex'], 1)

            # A present but unreadable parent is a conversion failure, not an absent preset.
            runtime.by_package.add(missing)
            def failed_export(packages, output, fmt):
                if missing in packages:
                    raise ValueError('conversion failed')
            runtime.export = failed_export
            with self.assertRaisesRegex(ValueError, 'conversion failed'):
                prepare_materials(runtime, [mesh], plan_directory=root / 'fresh')

    def test_batched_materials_keep_their_own_scalar_parameters(self):
        from asset_pipeline.materials import prepare_materials
        objects = {}
        packages = []
        for number in (2, 5):
            package = f'X6Game/Content/Mesh{number}.uasset'
            packages.append(package)
            objects[package] = [{'Type': 'StaticMesh', 'Properties': {'StaticMaterials': [
                {'MaterialInterface': {'ObjectPath': f'/Game/MI_{number}.0'}}]}}]
            objects[f'X6Game/Content/MI_{number}.uasset'] = [{'Type': 'MaterialInstanceConstant', 'Properties': {
                'ScalarParameterValues': [{'ParameterInfo': {'Name': 'Fade Distance'}, 'ParameterValue': number * 100}]}}]
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            runtime = SimpleNamespace(directory=root, version='v', by_package={}, export=lambda *_: None,
                                      read_objects=lambda _, p: objects[p], current=lambda **_: True)
            prepare_materials(runtime, packages)
            for number, package in zip((2, 5), packages):
                file = root / 'materials' / Path(package).with_suffix('.json')
                self.assertEqual(json.loads(file.read_text())[f'MI_{number}']['terrainFadeDistance'], number)

    def test_real_tree_textures_win_over_master_placeholders(self):
        params = {'Albedo Tex Array': '/Game/T_Base_rgb_Array.0',
                  'Albedo Tex': '/Game/T_Pine_Bark_01_D.0',
                  'Normal Tex Array': '/Game/T_Generic_Normal_Array_01.0',
                  'Normal Tex': '/Game/T_Pine_Bark_01_N.0'}
        self.assertEqual(texture_parameter(params, PATTERNS['color']), params['Albedo Tex'])
        self.assertEqual(texture_parameter(params, PATTERNS['normal']), params['Normal Tex'])
        self.assertFalse(foliage_material('MI_oaktree_Bark_LOD01'))
        self.assertTrue(foliage_material('MI_oaktree_Leaf_LOD01'))

    def test_texture_array_switch_picks_the_leaf_array_over_a_stale_albedo(self):
        params = {'Albedo Tex Array': '/Game/Sorbusaria/T_Flower_D001.0',
                  'Albedo Tex': '/Game/Zelkova/T_Nature_zelkova_01_D02.0'}
        self.assertEqual(texture_parameter(params, albedo_patterns({'0)UseTextureArray': True})),
                         params['Albedo Tex Array'])
        self.assertEqual(texture_parameter(params, albedo_patterns({'0)UseAlbedoTextureArray': True})),
                         params['Albedo Tex Array'])
        # Without the switch (or with it explicitly off) the 2D albedo still wins.
        self.assertEqual(texture_parameter(params, albedo_patterns({})), params['Albedo Tex'])
        self.assertEqual(texture_parameter(params, albedo_patterns({'0)UseTextureArray': False})),
                         params['Albedo Tex'])
        # A master placeholder array must not beat a real 2D albedo.
        placeholders = {'Albedo Tex Array': '/Game/T_Base_rgb_Array.0',
                        'Albedo Tex': '/Game/T_Pine_Bark_01_D.0'}
        self.assertEqual(texture_parameter(placeholders, albedo_patterns({'0)UseTextureArray': True})),
                         placeholders['Albedo Tex'])

    def test_actual_dye_arrays_still_take_priority(self):
        params = {'DiffusePatternArray': '/Game/T_Furniture_D_Array.0',
                  'Albedo Tex': '/Game/T_Furniture_D.0'}
        self.assertEqual(texture_parameter(params, PATTERNS['color']), params['DiffusePatternArray'])

    def test_skeletal_serialized_slots_are_outside_properties(self):
        slot = {'MaterialSlotName': 'MI_Chair', 'Material': {'ObjectPath': '/Game/Chair/MI_Chair.0'}}
        objects = [{'Type': 'AnimCurveMetaData'},
                   {'Type': 'SkeletalMesh', 'Properties': {'Skeleton': {}},
                    'SkeletalMaterials': [slot]}]
        self.assertEqual(mesh_material_slots(objects), [slot])

    def test_static_slots_and_indices_preserved(self):
        slots = [{'MaterialInterface': None}, {'MaterialInterface': {'ObjectPath': '/Game/Wall/MI.0'}}]
        self.assertEqual(mesh_material_slots([{'Type': 'StaticMesh', 'Properties': {'StaticMaterials': slots}}]), slots)
