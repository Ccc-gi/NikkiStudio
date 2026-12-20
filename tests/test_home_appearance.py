import unittest
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from asset_pipeline.home_appearance import appearance_components, public_appearance
from adapters.package_paths import CONTENT_ROOTS, package_path
from asset_pipeline.materials import prepare_materials


def mesh(name='Model'):
    return {'AssetPathName': f'/GF_FG_NikkiHome/Assets/{name}.{name}'}


class HomeAppearanceTests(unittest.TestCase):
    def test_big_star_event_objects_are_excluded_from_every_placement_type(self):
        event = {'Tags_1_GUID': ['HomeDock_BigStar']}
        ordinary = {'MeshData_2_GUID': {'Mesh_3_GUID': mesh('Ordinary')},
                    'Tags_1_GUID': ['HomeDock_OtherTag']}
        static = [{'Properties': {
            'StaticMeshData': [{**event, 'MeshData_2_GUID': {'Mesh_3_GUID': mesh('Crack')}}, ordinary],
            'ISMData': [{**event, 'Mesh_2_GUID': mesh('Debris'), 'InstanceTransforms_3_GUID': [{}]}]}}]
        layers = [{'Properties': {'DataList': [{**event, 'ComponentMeshInfo_2_GUID': [
            {'Value': {'Mesh_3_GUID': mesh('EventProp')}}]}]}}]
        result = appearance_components(static, layers)
        self.assertEqual([c['package'] for c in result], [package_path(mesh('Ordinary')['AssetPathName'])])

    def test_override_keeps_exported_slot_name_and_separate_plan(self):
        package = package_path('/Game/Model')
        replacement = package_path('/Game/NewMaterial')
        objects = {package: [{'Type': 'StaticMesh', 'Properties': {'StaticMaterials': [
            {'MaterialInterface': {'ObjectPath': '/Game/OriginalMaterial.0'}}]}}],
            replacement: [{'Type': 'MaterialInstanceConstant', 'Properties': {
                'ScalarParameterValues': [{'ParameterInfo': {'Name': 'Roughness'}, 'ParameterValue': .25}]}}]}
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            target = root / 'assets' / Path(package).with_suffix('.glb')
            target.parent.mkdir(parents=True)
            target.touch()
            runtime = SimpleNamespace(directory=root, version='test', by_package={}, export=Mock(),
                read_objects=lambda _, p: objects[p], current=lambda **_: True)
            plan = root / 'appearance-materials' / 'replacement'
            with patch('asset_pipeline.runtime.glb_document', return_value={'materials': [{'name': 'OriginalMaterial'}]}):
                prepare_materials(runtime, [package], overrides={package: ['/Game/NewMaterial.0']}, plan_directory=plan)
            import json
            result = json.loads((plan / Path(package).with_suffix('.json')).read_bytes())
            self.assertEqual(result['OriginalMaterial']['source'], replacement)
            self.assertFalse((root / 'materials').exists())

    def test_cached_models_do_not_issue_an_empty_export(self):
        with tempfile.TemporaryDirectory() as folder:
            directory = Path(folder)
            package = package_path(mesh()['AssetPathName'])
            target = directory / 'assets' / Path(package).with_suffix('.glb')
            target.parent.mkdir(parents=True)
            target.touch()
            base = CONTENT_ROOTS[1] + 'Config/DesignerConfigs/HomeNew/Dock/DA/'
            sources = [base + f'DA_DockAppearance_{kind}_1.uasset' for kind in ('Static', 'DataLayer')]
            runtime = SimpleNamespace(directory=directory, by_package={p: [] for p in sources + [package]},
                export=Mock(), asset_url=lambda p: '/asset/test/' + p,
                read_objects=lambda root, p: [{'Properties': {'StaticMeshData': [
                    {'MeshData_1_GUID': {'Mesh_2_GUID': mesh()}}]}}] if 'Static_1' in p else [])
            with patch('asset_pipeline.home_appearance.glb_document'):
                for _ in range(2):
                    self.assertEqual(public_appearance(runtime, 1)['missingModels'], 0)
            self.assertEqual(runtime.export.call_count, 2)
            for call in runtime.export.call_args_list:
                self.assertTrue(call.args[0])
                self.assertEqual(call.args[2], 'json')

    def test_static_and_instanced_meshes_preserve_parent_and_local_transforms(self):
        parent = {'Translation': {'X': 100}, 'Rotation': {'Z': .7071, 'W': .7071},
                  'Scale3D': {'X': 2, 'Y': 3, 'Z': 4}}
        instances = [{'Translation': {'X': 20}}, {'Translation': {'Y': 30}}]
        props = {'StaticMeshData': [{'Transform_1_GUID': parent,
                  'MeshData_2_GUID': {'Mesh_3_GUID': mesh(), 'Materials_4_GUID': [mesh('Material')]}}],
                 'ISMData': [{'Transform_1_GUID': parent, 'Mesh_2_GUID': mesh(),
                              'InstanceTransforms_3_GUID': instances, 'CustomData_4_GUID': []}]}
        result = appearance_components([{'Properties': props}], [])
        self.assertEqual(len(result), 2)
        self.assertEqual(result[0]['quaternion'], parent['Rotation'])
        self.assertEqual(result[0]['scale'], parent['Scale3D'])
        self.assertEqual(result[0]['materialOverrides'], [mesh('Material')['AssetPathName']])
        self.assertEqual(result[1]['instances'], instances)
        self.assertIsNone(result[1]['colorLayer'])

    def test_layers_preserve_relative_transforms_and_skip_empty_optional_mesh(self):
        actor = {'Translation': {'X': 100}}
        child = {'Translation': {'Y': 30}, 'Rotation': {'Z': 1, 'W': 0}}
        layer = [{'Properties': {'DataList': [{'Transform_1_GUID': actor,
                  'ComponentMeshInfo_2_GUID': [
                      {'Value': {'Mesh_3_GUID': mesh(), 'RelativeTransform_4_GUID': child}},
                      {'Value': {'Mesh_3_GUID': {'AssetPathName': ''}}}]}]}}]
        result = appearance_components([], layer)
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]['location'], actor['Translation'])
        self.assertEqual(result[0]['instances'], [child])

    def test_per_instance_colors_split_without_losing_or_duplicating_instances(self):
        transforms = [{'Translation': {'X': i}} for i in range(3)]
        data = [{'Properties': {'ISMData': [{'Mesh_1_GUID': mesh(),
                 'InstanceTransforms_2_GUID': transforms, 'CustomData_3_GUID': [1, 0, 1]}]}}]
        result = appearance_components(data, [])
        self.assertEqual([c['colorLayer'] for c in result], [1, 0])
        self.assertEqual(result[0]['instances'], [transforms[0], transforms[2]])
        self.assertEqual(result[1]['instances'], [transforms[1]])
