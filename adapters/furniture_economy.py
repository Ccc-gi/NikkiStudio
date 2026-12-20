"""Read home load, batch crafting and finished-item offers from the mounted PaperBin."""
import re
import struct

from adapters.paperbin_catalog import Reader, resource_reference


CURRENCIES = {14: ('普通货币购买', '万象星实'), 29: ('特殊币购买', '乐园基石'),
              38: ('特殊币购买', '菲狄斯金币')}


def _furniture_records(data):
    for match in re.finditer(rb'\xf0([\x45\x46]...)', data, re.S):
        ident = struct.unpack('>I', match[1])[0]
        if 1170000000 <= ident < 1180000000:
            yield match.start(), ident


def _loads(data, records):
    # Find a counted table of distinct furniture IDs. Variable metadata arrays
    # follow the five fixed fields. Reject incomplete or ambiguous tables.
    candidates = []
    table_end = 0
    for index, (pos, _) in enumerate(records):
        if index < table_end or pos < 2 or not 128 <= data[pos-2] < 192:
            continue
        count = Reader(data, pos-2).integer()
        if not 128 <= count <= min(10000, len(records)-index):
            continue
        values = {}
        for offset in range(index, index+count):
            start, ident = records[offset]
            if ident in values or (offset > index and not 13 <= start-records[offset-1][0] <= 256):
                break
            try:
                r = Reader(data, start+5)
                load, _, kind, mode, flag = (r.integer() for _ in range(5))
                if load > 1000000 or kind > 16 or mode > 16 or flag > 1:
                    break
                for _ in range(3):
                    r.integer()
            except ValueError:
                break
            values[ident] = load
        else:
            candidates.append(values)
            table_end = index + count
    return candidates[0] if len(candidates) == 1 else {}


def _recipes(data):
    # Blueprint, product, ingredients, duration, stack limit, output, variant.
    recipes = {}
    for hit in re.finditer(rb'\xf0\x50[\x77-\x79]..\xf0[\x45\x46]...', data, re.S):
        r = Reader(data, hit.start())
        try:
            design, ident, n = r.integer(), r.integer(), r.integer()
            if not (1350010000 <= design < 1350110000 and
                    1170000000 <= ident < 1180000000 and 1 <= n <= 16):
                continue
            parts = [(r.integer(), r.integer()) for _ in range(n)]
            _, limit, output, variant = (r.integer() for _ in range(4))
            if limit != 9999 or not 1 <= output <= 9999 or variant not in (1, 2):
                continue
            if any(not key or not amount for key, amount in parts):
                continue
            recipes[ident] = (design, output, parts)
        except ValueError:
            continue
    return recipes


def _materials(data, ids):
    names, units, icons = {}, {}, {}
    for hit in re.finditer(rb'ItemName_(\d{1,10})\x06TbItem', data):
        ident = int(hit[1])
        if ident in ids:
            try:
                names[ident] = Reader(data, hit.end()).string()
            except ValueError:
                continue
    for hit in re.finditer(rb'\xf0(.{4})[\x01-\x7f]ItemName_(\d{1,10})', data, re.S):
        ident = int(hit[2])
        if ident not in ids or struct.unpack('>I', hit[1])[0] != ident:
            continue
        try:
            r = Reader(data, hit.end())
            r.string()
            for _ in range(3):
                r.integer()
            unit = r.integer()
            if unit in (0, 2):
                units[ident] = 'kg' if unit == 2 else '个'
            r.integer()
            r.integer()
            icon = resource_reference(r.string())
            if icon:
                icons[ident] = icon
        except ValueError:
            continue
    return {key: {'id': key, 'name': names.get(key) or str(key),
                  'unit': units.get(key, '原始单位'),
                  **({'sourceIcon': icons[key]} if key in icons else {})} for key in ids}


def _offer(data, pos):
    # Require the shop product header and price trailer. Other tables include
    # sell values in the same currency. Blueprint offers have a different ID.
    if pos < 17:
        return
    r = Reader(data, pos+5)
    try:
        pack, n, coin, price = (r.integer() for _ in range(4))
    except ValueError:
        return
    if not (1 <= pack <= 9999 and n == 1 and price and coin in CURRENCIES):
        return
    window = {}
    if data[r.pos:r.pos+2] != b'\0\0':
        try:
            begin, start, end, stop = (r.integer() for _ in range(4))
        except ValueError:
            return
        if begin != 1 or end != 1 or not 1500000000 < start < stop < 4102444800:
            return
        window = {'start': start, 'stop': stop}
    if coin == 14:
        standard = (data[pos-17:pos-12] == data[pos:pos+5] and
                    data[pos-7:pos-4] == b'\xf0\x50\x77' and data[pos-2:pos] == b'\1\1')
        tiered = data[pos-7:pos-3] == b'\xf0\x17\xa1\x94' and data[pos-1] == 1
        unlocked = data[pos-8:pos-4] == b'\xf0\x58\x07\x40' and data[pos-2:pos] == b'\1\1'
        if not (standard or tiered or unlocked):
            return
    elif data[pos-2:pos] != b'\0\1':
        return
    method, name = CURRENCIES[coin]
    return {'method': method, 'currencyId': coin, 'currency': name, 'pack': pack, 'price': price, **window}


def parse_economy(data, ids):
    ids = {int(key) for key in ids if str(key).isdigit()}
    records = list(_furniture_records(data))
    loads = _loads(data, records)
    recipes = _recipes(data)
    materials = _materials(data, {key for _, _, parts in recipes.values() for key, _ in parts})
    result = {str(key): {'load': loads.get(key), 'recipe': None, 'offers': []} for key in ids}
    for key in ids & recipes.keys():
        design, output, parts = recipes[key]
        # Quantities remain integral. Weight is stored in tenths of a kg.
        result[str(key)]['recipe'] = {'designId': design, 'output': output, 'materials': [
            {**materials[item], 'raw': quantity} for item, quantity in parts]}
    for pos, key in records:
        if key in ids:
            # Group 34 in the home exchange table consists of transplantable
            # trees. Its star-fruit value is not a finished-item offer.
            if (data[pos+5:pos+7] == b'\x00\x22' and data[pos+8:pos+10] == b'\x01\x0e'
                    and 1 <= data[pos+7] <= 16):
                result[str(key)]['transplant'] = True
            offer = _offer(data, pos)
            offers = result[str(key)]['offers']
            if offer and offer not in offers:
                offers.append(offer)
    return result
