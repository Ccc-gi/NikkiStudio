import unittest

from adapters.furniture_economy import parse_economy
from test_catalog import integer, string


def packed(*values):
    return b''.join(integer(value) for value in values)


class EconomyTests(unittest.TestCase):
    item = 1170000111

    def parse(self, data):
        return parse_economy(data, [self.item])[str(self.item)]

    def test_distinguish_zero_and_missing_load(self):
        data = b'prefix' + integer(128) + b''.join(
            packed(self.item+i, i, 1, 0, 0, 0, 1, 2, 0, 0) for i in range(128))
        self.assertEqual(self.parse(data)['load'], 0)
        self.assertEqual(parse_economy(data, [self.item+5])[str(self.item+5)]['load'], 5)
        self.assertIsNone(self.parse(data[:-12])['load'])
        self.assertIsNone(self.parse(data+data)['load'])

    def test_recipe_and_localized_weight(self):
        fish = 1110010199
        key = string('ItemName_'+str(fish))
        data = key+string('TbItem')+string('测试鱼')
        data += integer(fish)+key+string('')+packed(1, 2, 3, 2, 100, 1)
        for design in (1350010010, 1350100010):
            row = packed(design, self.item, 1, fish, 25, 60, 9999, 6, 1)
            recipe = self.parse(data+row)['recipe']
            self.assertEqual(recipe['output'], 6)
            self.assertEqual(recipe['materials'], [{'id': fish, 'name': '测试鱼', 'raw': 25, 'unit': 'kg'}])
            icon = '/GF_3_X/UI/Materials/Fish'
            with_icon = self.parse(data+string(icon)+row)['recipe']
            self.assertEqual(with_icon['materials'][0]['sourceIcon'], icon)
            self.assertIsNone(self.parse(data+row[:-1])['recipe'])

    def test_finished_offer_duplicates_sell_values_and_expired_window(self):
        normal = packed(self.item, 2434154185, 1350010010, 1, 1, self.item, 1, 1, 14, 125, 0, 0)
        premium = packed(0, 1, self.item, 10, 1, 29, 400)
        window = packed(1, 1700000000, 1, 1800000000)
        sell = packed(self.item, 1, 1, 14, 999, 0, 0)
        offers = self.parse(normal+normal+premium+window+sell)['offers']
        self.assertEqual([o['price'] for o in offers], [125, 400])
        self.assertEqual(offers[1]['stop'], 1800000000)
        self.assertEqual(offers[1]['pack'], 10)
        self.assertEqual(offers[1]['method'], '特殊币购买')
        self.assertTrue(self.parse(packed(self.item, 0, 34, 8, 1, 14, 150))['transplant'])
