import json
import tempfile
import unittest
from pathlib import Path

from asset_pipeline.hism import parse
from asset_pipeline.runtime import Runtime, package_path


def transform(x=0, y=0, z=0, scale=1.0, quaternion=None):
    return {'Translation': {'X': x, 'Y': y, 'Z': z},
            'Rotation': {'X': 0, 'Y': 0, 'Z': 0, 'W': 1} if quaternion is None
            else dict(zip(('X', 'Y', 'Z', 'W'), quaternion)),
            'Scale3D': {'X': scale, 'Y': scale, 'Z': scale}}


class HismInfoTests(unittest.TestCase):
    def test_instances_become_components_with_local_transforms(self):
        objects = [{'Properties': {'HISMInfoMap': [{
            'Key': "StaticMesh'/Game/UI/SysHome/Assets/NHNature/S_NHNature_Shrub_153/S_NHNature_Shrub_153.S_NHNature_Shrub_153'",
            'Value': {'InstanceTransforms_7_F771': [transform(60, 72, 0, 0.85), transform(-152, -35, 5, 1.0)],
                      'CompRelativeTransform_2_0DF2': transform()}}]}}]
        components = parse(objects)
        self.assertEqual(len(components), 2)
        self.assertEqual(components[0]['package'], '/Game/UI/SysHome/Assets/NHNature/S_NHNature_Shrub_153/S_NHNature_Shrub_153')
        self.assertEqual(components[0]['component_name'], 'S_NHNature_Shrub_153_0')
        self.assertEqual(components[0]['translation'], [60.0, 72.0, 0.0])
        self.assertEqual(components[0]['scale'], [0.85, 0.85, 0.85])
        self.assertEqual(components[1]['translation'], [-152.0, -35.0, 5.0])

    def test_component_relative_transform_is_composed(self):
        objects = [{'Properties': {'HISMInfoMap': [{
            'Key': "StaticMesh'/Game/A/S.S'",
            'Value': {'InstanceTransforms_1': [transform(5, 0, 0, 1.0)],
                      'CompRelativeTransform_2': transform(10, 0, 0, 2.0)}}]}}]
        component = parse(objects)[0]
        self.assertEqual(component['translation'], [20.0, 0.0, 0.0])
        self.assertEqual(component['scale'], [2.0, 2.0, 2.0])

    def test_missing_rotation_and_scale_use_identity(self):
        objects = [{'Properties': {'HISMInfoMap': [{
            'Key': "StaticMesh'/Game/A/S.S'",
            'Value': {'InstanceTransforms_1': [{'Translation': {'X': 1, 'Y': 2, 'Z': 3}}]}}]}}]
        component = parse(objects)[0]
        self.assertEqual(component['translation'], [1.0, 2.0, 3.0])
        self.assertEqual(component['quaternion'], [0.0, 0.0, 0.0, 1.0])
        self.assertEqual(component['scale'], [1.0, 1.0, 1.0])

    def test_malformed_or_empty_entries_are_ignored(self):
        objects = [{'Properties': {'HISMInfoMap': [
            {'Key': 'StaticMesh', 'Value': {'InstanceTransforms_1': [transform()]}},
            {'Key': "StaticMesh'/Game/A/S.S'", 'Value': {'InstanceTransforms_1': []}}]}}]
        self.assertEqual(parse(objects), [])

    def test_item_fallback_exports_hism_info_and_filters_missing_meshes(self):
        mesh = package_path('/Game/UI/SysHome/Assets/NHNature/S_NHNature_Shrub_153/S_NHNature_Shrub_153')
        objects = [{'Properties': {'HISMInfoMap': [
            {'Key': "StaticMesh'/Game/UI/SysHome/Assets/NHNature/S_NHNature_Shrub_153/S_NHNature_Shrub_153.S_NHNature_Shrub_153'",
             'Value': {'InstanceTransforms_1': [transform(1, 2, 3)]}},
            {'Key': "StaticMesh'/Game/UI/SysHome/Assets/NHNature/S_Missing/S_Missing.S_Missing'",
             'Value': {'InstanceTransforms_1': [transform()]}}]}}]
        with tempfile.TemporaryDirectory() as temp:
            runtime = Runtime.__new__(Runtime)
            runtime.by_package = {mesh, package_path('/Game/Config/DesignerConfigs/HomeNew/Object/HISMInfo/DA_HISMInfo_1170001259')}
            runtime.directory = Path(temp)
            runtime.version = 'test'
            runtime.asset_url = lambda package: '/asset/test/' + Path(package).with_suffix('.glb').as_posix()
            exports = []

            def export(packages, output, fmt):
                exports.extend(packages)
                target = Path(output) / Path(packages[0]).with_suffix('.json')
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(json.dumps(objects), encoding='utf-8')

            runtime.export = export
            unresolved = []
            components = runtime._hism_components('1170001259', unresolved)
            self.assertEqual(exports, ['X6Game/Content/Config/DesignerConfigs/HomeNew/Object/HISMInfo/DA_HISMInfo_1170001259.uasset'])
            self.assertEqual(len(components), 1)
            self.assertEqual(components[0]['package'], mesh)
            self.assertEqual(components[0]['component_name'], 'S_NHNature_Shrub_153_0')
            self.assertEqual(components[0]['translation'], [1.0, 2.0, 3.0])
            self.assertEqual(unresolved, ['Missing HISM mesh: ' + package_path('/Game/UI/SysHome/Assets/NHNature/S_Missing/S_Missing')])


if __name__ == '__main__':
    unittest.main()
