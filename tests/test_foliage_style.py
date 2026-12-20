import tempfile
import unittest
from pathlib import Path

from PIL import Image

from asset_pipeline.foliage_style import icon_style
from asset_pipeline.runtime import Runtime


def icon(path, colours):
    image = Image.new('RGBA', (64, 64), (255, 255, 255, 0))
    image.putdata([(*colour, 255) for colour in colours] + [(0, 0, 0, 0)] * (64 * 64 - len(colours)))
    image.save(path)


class FoliageStyleTests(unittest.TestCase):
    def test_icon_tint_is_derived_from_chromatic_pixels(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'pink.png'
            icon(path, [(208, 96, 144)] * 1600)
            style = icon_style(path)
            self.assertFalse(style['green'])
            self.assertIsNotNone(style['tint'])
            self.assertEqual(style['tint'][0], 1.0)
            self.assertLess(style['tint'][1], style['tint'][2])

    def test_green_icons_keep_their_texture(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'green.png'
            icon(path, [(80, 120, 48)] * 1600)
            self.assertTrue(icon_style(path)['green'])

    def test_small_flower_icons_select_the_second_array_layer(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'flower.png'
            icon(path, [(190, 160, 175)] * 200 + [(90, 70, 55)] * 200)
            runtime = Runtime.__new__(Runtime)
            runtime._item_styles = {}
            runtime.version = 'test'
            runtime.catalog_items = {'1170000532': {'sourceIcon': '/Game/UI/Icon/1170000532.uasset'}}
            runtime.icon_url = lambda reference: '/api/icon/test/X6Game/Content/UI/Icon/1170000532.png'
            runtime.icon = lambda reference: path
            self.assertEqual(runtime._item_style('1170000532'), {'materialColorLayer': 1})

    def test_green_items_do_not_get_a_tint(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'green.png'
            icon(path, [(80, 120, 48)] * 1600)
            runtime = Runtime.__new__(Runtime)
            runtime._item_styles = {}
            runtime.version = 'test'
            runtime.catalog_items = {'1170000536': {'sourceIcon': '/Game/UI/Icon/1170000536.uasset'}}
            runtime.icon_url = lambda reference: '/api/icon/test/X6Game/Content/UI/Icon/1170000536.png'
            runtime.icon = lambda reference: path
            self.assertEqual(runtime._item_style('1170000536'), {})


if __name__ == '__main__':
    unittest.main()
