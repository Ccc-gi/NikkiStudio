import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from asset_pipeline.home_scene import MAPS, AREA_MAP, public_scene, central_boundary


class HomeSceneTests(unittest.TestCase):
    def test_island_layer_selects_only_named_rocks_below_ground(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);name='S_NHNature_Stone_17';package=f'X6Game/Content/Test/{name}.uasset'
            def model(ref,z):return {'Type':'StaticMeshComponent','Properties':{
                'KnownMeshName':ref,'RelativeLocation':{'Z':z}}}
            objects=[model('/Game/Test/'+name,-11327),model('/Game/Test/'+name,0),model('/Game/Test/Other',-1000)]
            for path in MAPS:
                target=root/'home-map'/Path(path).with_suffix('.json');target.parent.mkdir(parents=True,exist_ok=True)
                target.write_text(json.dumps(objects if path.endswith('D_NikkiHome01_LA_07_PP.umap') else []),encoding='utf-8')
            target=root/'home-map'/Path(AREA_MAP).with_suffix('.json');target.parent.mkdir(parents=True,exist_ok=True);target.write_text('[]')
            glb=root/'assets'/Path(package).with_suffix('.glb');glb.parent.mkdir(parents=True);glb.write_bytes(b'x')
            runtime=SimpleNamespace(config={'parserWorker':'worker'},directory=root,by_package={package:[]},asset_url=lambda _: '/asset/version/rock.glb')
            with patch('asset_pipeline.home_scene.glb_document'),patch('asset_pipeline.home_scene.central_boundary',return_value=[]),patch('asset_pipeline.home_scene.shore_layers',return_value={}):
                result=public_scene(runtime)
            self.assertEqual(len(result['components']),1)
            self.assertEqual(result['components'][0]['location']['Z'],-11327)

    def test_reconstructs_unordered_spline_and_actor_transform(self):
        owner={'ObjectName': 'PCG_SplineMesh_MulArray_C_5'}
        root={'Type':'SceneComponent','Outer':owner,'Properties':{
            'RelativeLocation':{'X':100,'Y':200},'RelativeRotation':{'Yaw':90}}}
        def segment(a,b):
            return {'Type':'SplineMeshComponent','Outer':owner,'Properties':{'SplineParams':{
                'StartPos':{'X':a[0],'Y':a[1]},'EndPos':{'X':b[0],'Y':b[1]}}}}
        points=central_boundary([root,segment((100,0),(100,100)),segment((0,100),(0,0)),
                                 segment((100,100),(0,100)),segment((0,0),(100,0))])
        self.assertEqual(len(points),4)
        self.assertEqual({(round(x),round(y)) for x,y in points},{(1,2),(1,3),(0,3),(0,2)})

    def test_preserves_instanced_and_static_placements(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder); package='X6Game/Content/Test/Model.uasset'
            objects=[{'Type': 'InstancedStaticMeshComponent',
                      'Properties': {'KnownMeshName': '/Game/Test/Model', 'RelativeLocation': {'X': 100}},
                      'PerInstanceSMData': [{'TransformData': {'Translation': {'X': 20}}}]},
                     {'Type': 'StaticMeshComponent', 'Properties': {'KnownMeshName': '/Game/Test/Model',
                                                                     'RelativeLocation': {'Y': 30}}}]
            for i, path in enumerate(MAPS):
                target=root/'home-map'/Path(path).with_suffix('.json'); target.parent.mkdir(parents=True,exist_ok=True)
                target.write_text(json.dumps(objects if i == 0 else []),encoding='utf-8')
            target=root/'home-map'/Path(AREA_MAP).with_suffix('.json');target.parent.mkdir(parents=True,exist_ok=True)
            target.write_text('[]',encoding='utf-8')
            glb=root/'assets'/Path(package).with_suffix('.glb'); glb.parent.mkdir(parents=True); glb.write_bytes(b'x')
            runtime=SimpleNamespace(config={'parserWorker': 'worker'},directory=root,by_package={package: []},
                                    asset_url=lambda _: '/asset/version/model.glb')
            with patch('asset_pipeline.home_scene.glb_document'), patch('asset_pipeline.home_scene.central_boundary',return_value=[[0,0],[1,0],[0,1]]), patch('asset_pipeline.home_scene.shore_layers',return_value={}):
                result=public_scene(runtime)
            self.assertEqual(len(result['components']),2)
            self.assertEqual(result['components'][0]['instances'][0]['Translation']['X'],20)
            self.assertEqual(result['components'][1]['instances'],[{}])
            self.assertEqual(result['missingModels'],0)


if __name__ == '__main__':
    unittest.main()
