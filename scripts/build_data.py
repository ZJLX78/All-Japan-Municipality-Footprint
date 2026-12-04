import json
import math
import re
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW_TOPO = ROOT / "data" / "raw_n03_s0010.json"
LOCALGOV = ROOT / "data" / "localgovjp.json"
SHINKANSEN_GEO = ROOT / "data" / "trainrouter_routes.geojson"
OUT_JSON = ROOT / "assets" / "japan-municipalities.json"

SHINKANSEN_META = {
    "tokaido-shinkansen": ("東海道新幹線", "东海道新干线", "Tokaido Shinkansen"),
    "sanyo-shinkansen": ("山陽新幹線", "山阳新干线", "Sanyo Shinkansen"),
    "kyushu-shinkansen": ("九州新幹線", "九州新干线", "Kyushu Shinkansen"),
    "nishi-kyushu-shinkansen": ("西九州新幹線", "西九州新干线", "Nishi-Kyushu Shinkansen"),
    "tohoku-hokkaido-shinkansen": ("東北・北海道新幹線", "东北·北海道新干线", "Tohoku & Hokkaido Shinkansen"),
    "joetsu-shinkansen": ("上越新幹線", "上越新干线", "Joetsu Shinkansen"),
    "hokuriku-shinkansen": ("北陸新幹線", "北陆新干线", "Hokuriku Shinkansen"),
    "akita-shinkansen": ("秋田新幹線", "秋田新干线", "Akita Shinkansen"),
    "yamagata-shinkansen": ("山形新幹線", "山形新干线", "Yamagata Shinkansen"),
}

# 47 Prefectures metadata: code, ja, zh, en, region_key
PREFECTURES = [
    ("01", "北海道", "北海道", "Hokkaido", "hokkaido"),
    ("02", "青森県", "青森县", "Aomori", "tohoku"),
    ("03", "岩手県", "岩手县", "Iwate", "tohoku"),
    ("04", "宮城県", "宫城县", "Miyagi", "tohoku"),
    ("05", "秋田県", "秋田县", "Akita", "tohoku"),
    ("06", "山形県", "山形县", "Yamagata", "tohoku"),
    ("07", "福島県", "福岛县", "Fukushima", "tohoku"),
    ("08", "茨城県", "茨城县", "Ibaraki", "kanto"),
    ("09", "栃木県", "栃木县", "Tochigi", "kanto"),
    ("10", "群馬県", "群马县", "Gunma", "kanto"),
    ("11", "埼玉県", "埼玉县", "Saitama", "kanto"),
    ("12", "千葉県", "千叶县", "Chiba", "kanto"),
    ("13", "東京都", "东京都", "Tokyo", "kanto"),
    ("14", "神奈川県", "神奈川县", "Kanagawa", "kanto"),
    ("15", "新潟県", "新潟县", "Niigata", "chubu"),
    ("16", "富山県", "富山县", "Toyama", "chubu"),
    ("17", "石川県", "石川县", "Ishikawa", "chubu"),
    ("18", "福井県", "福井县", "Fukui", "chubu"),
    ("19", "山梨県", "山梨县", "Yamanashi", "chubu"),
    ("20", "長野県", "长野县", "Nagano", "chubu"),
    ("21", "岐阜県", "岐阜县", "Gifu", "chubu"),
    ("22", "静岡県", "静冈县", "Shizuoka", "chubu"),
    ("23", "愛知県", "爱知县", "Aichi", "chubu"),
    ("24", "三重県", "三重县", "Mie", "kinki"),
    ("25", "滋賀県", "滋贺县", "Shiga", "kinki"),
    ("26", "京都府", "京都府", "Kyoto", "kinki"),
    ("27", "大阪府", "大阪府", "Osaka", "kinki"),
    ("28", "兵庫県", "兵库县", "Hyogo", "kinki"),
    ("29", "奈良県", "奈良县", "Nara", "kinki"),
    ("30", "和歌山県", "和歌山县", "Wakayama", "kinki"),
    ("31", "鳥取県", "鸟取县", "Tottori", "chugoku"),
    ("32", "島根県", "岛根县", "Shimane", "chugoku"),
    ("33", "岡山県", "冈山县", "Okayama", "chugoku"),
    ("34", "広島県", "广岛县", "Hiroshima", "chugoku"),
    ("35", "山口県", "山口县", "Yamaguchi", "chugoku"),
    ("36", "徳島県", "德岛县", "Tokushima", "shikoku"),
    ("37", "香川県", "香川县", "Kagawa", "shikoku"),
    ("38", "愛媛県", "爱媛县", "Ehime", "shikoku"),
    ("39", "高知県", "高知县", "Kochi", "shikoku"),
    ("40", "福岡県", "福冈县", "Fukuoka", "kyushu"),
    ("41", "佐賀県", "佐贺县", "Saga", "kyushu"),
    ("42", "長崎県", "长崎县", "Nagasaki", "kyushu"),
    ("43", "熊本県", "熊本县", "Kumamoto", "kyushu"),
    ("44", "大分県", "大分县", "Oita", "kyushu"),
    ("45", "宮崎県", "宫崎县", "Miyazaki", "kyushu"),
    ("46", "鹿児島県", "鹿儿岛县", "Kagoshima", "kyushu"),
    ("47", "沖縄県", "冲绳县", "Okinawa", "kyushu"),
]
PREF_BY_JA = {ja: (code, ja, zh, en, reg) for code, ja, zh, en, reg in PREFECTURES}

# Official 5-digit municipal codes for the 20 designated cities
DESIGNATED_CITY_CODES = {
    "札幌市": "01100",
    "仙台市": "04100",
    "さいたま市": "11100",
    "千葉市": "12100",
    "横浜市": "14100",
    "川崎市": "14130",
    "相模原市": "14150",
    "新潟市": "15100",
    "静岡市": "22100",
    "浜松市": "22130",
    "名古屋市": "23100",
    "京都市": "26100",
    "大阪市": "27100",
    "堺市": "27140",
    "神戸市": "28100",
    "岡山市": "33100",
    "広島市": "34100",
    "北九州市": "40100",
    "福岡市": "40130",
    "熊本市": "43100",
}

# Specific zh-CN overrides for kana-containing / special municipality names
ZH_SPECIAL_NAMES = {
    "いなべ市": "员弁市",
    "みやき町": "三养基町",
    "吉野ヶ里町": "吉野里町",
    "たつの市": "龙野市",
    "南あわじ市": "南淡路市",
    "えりも町": "襟裳町",
    "せたな町": "濑棚町",
    "むかわ町": "鹉川町",
    "ニセコ町": "二世古町",
    "上ノ国町": "上之国町",
    "新ひだか町": "新日高町",
    "いすみ市": "夷隅市",
    "袖ケ浦市": "袖浦市",
    "鎌ケ谷市": "镰谷市",
    "かつらぎ町": "葛城町",
    "すさみ町": "周参见町",
    "みなべ町": "南部町",
    "紀の川市": "纪之川市",
    "さいたま市": "埼玉市",
    "ときがわ町": "都几川町",
    "ふじみ野市": "富士见野市",
    "鶴ヶ島市": "鹤岛市",
    "七ヶ宿町": "七宿町",
    "七ヶ浜町": "七滨町",
    "えびの市": "虾野市",
    "五ヶ瀬町": "五濑町",
    "南アルプス市": "南阿尔卑斯市",
    "関ケ原町": "关原町",
    "金ケ崎町": "金崎町",
    "西ノ島町": "西之岛町",
    "隠岐の島町": "隐岐之岛町",
    "つるぎ町": "剑町",
    "東みよし町": "东三好町",
    "あま市": "海部市",
    "みよし市": "三好市",
    "あきる野市": "秋留野市",
    "日の出町": "日出町",
    "青ヶ島村": "青岛村",
    "さくら市": "樱市",
    "うるま市": "宇流麻市",
    "あさぎり町": "朝雾町",
    "かほく市": "河北市",
    "茅ヶ崎市": "茅崎市",
    "あわら市": "芦原市",
    "おおい町": "大饭町",
    "うきは市": "浮羽市",
    "みやこ町": "京都町",
    "みやま市": "三山市",
    "いわき市": "磐城市",
    "にかほ市": "仁贺保市",
    "みどり市": "绿市",
    "みなかみ町": "水上町",
    "かすみがうら市": "霞浦市",
    "つくばみらい市": "筑波未来市",
    "つくば市": "筑波市",
    "ひたちなか市": "常陆那珂市",
    "龍ケ崎市": "龙崎市",
    "山ノ内町": "山之内町",
    "駒ヶ根市": "驹根市",
    "おいらせ町": "奥入濑町",
    "つがる市": "津轻市",
    "むつ市": "陆奥市",
    "六ヶ所村": "六所村",
    "外ヶ浜町": "外滨町",
    "鰺ヶ沢町": "鲹泽町",
    "伊豆の国市": "伊豆之国市",
    "さぬき市": "赞岐市",
    "まんのう町": "满浓町",
    "東かがわ市": "东香川市",
    "いの町": "伊野町",
    "いちき串木野市": "市来串木野市",
    "さつま町": "萨摩町",
    "南さつま市": "南萨摩市",
    "梼原町": "梼原町",
    "蘂取村": "蕊取村",
}

# Comprehensive Japanese Shinjitai / Traditional Kanji -> Simplified Chinese mapping
# covering all 219 non-GB2312 characters seen in N03 + standard variants.
# Note: 潟 (Niigata), 塚 -> 冢, 﨑/崎 -> 崎, 埼 -> 埼 (Saitama)
KANJI_TO_ZH = str.maketrans({
    "並": "并", "亀": "龟", "倉": "仓", "値": "值", "倶": "俱", "備": "备",
    "児": "儿", "別": "别", "剣": "剑", "務": "务", "勝": "胜", "勢": "势",
    "呂": "吕", "員": "员", "唄": "呗", "喬": "乔", "呉": "吴", "場": "场", "塚": "冢",
    "塩": "盐", "増": "增", "壱": "壹", "売": "卖", "姫": "姬", "孫": "孙",
    "宮": "宫", "対": "对", "岡": "冈", "島": "岛", "嵐": "岚", "嶋": "岛",
    "巣": "巢", "巻": "卷", "帯": "带", "帰": "归", "広": "广", "張": "张",
    "徳": "德", "恵": "惠", "愛": "爱", "戸": "户", "払": "拂", "掛": "挂",
    "摂": "摄", "時": "时", "曇": "昙", "曽": "曾", "東": "东", "栃": "枥", "栄": "荣",
    "桜": "樱", "條": "条", "検": "检", "楢": "楢", "極": "极", "楽": "乐",
    "様": "样", "標": "标", "樹": "树", "橋": "桥", "檜": "桧", "歳": "岁",
    "気": "气", "氷": "冰", "沖": "冲", "沢": "泽", "淵": "渊", "渋": "涩",
    "湧": "涌", "湯": "汤", "満": "满", "滝": "泷", "濃": "浓", "瀬": "濑",
    "灘": "滩", "烏": "乌", "焼": "烧", "熱": "热", "爺": "爷", "爾": "尔",
    "産": "产", "発": "发", "県": "县", "磯": "矶", "種": "种", "稲": "稻",
    "穂": "穗", "積": "积", "竈": "灶", "竜": "龙", "築": "筑", "篠": "筱",
    "籠": "笼", "紀": "纪", "紋": "纹", "納": "纳", "紗": "纱", "結": "结",
    "綱": "纲", "網": "网", "綾": "绫", "総": "总", "練": "练", "縄": "绳",
    "績": "绩", "羅": "罗", "義": "义", "習": "习", "聖": "圣", "脇": "胁",
    "興": "兴", "舎": "舍", "舘": "馆", "苅": "刈", "荘": "庄", "華": "华",
    "葉": "叶", "蓮": "莲", "蔵": "藏", "薩": "萨", "藍": "蓝", "蘂": "蕊",
    "蘇": "苏", "蘭": "兰", "覇": "霸", "見": "见", "観": "观", "訓": "训",
    "訪": "访", "設": "设", "読": "读", "調": "调", "諏": "诹", "論": "论",
    "諫": "谏", "諸": "诸", "謝": "谢", "護": "护", "豊": "丰", "貝": "贝",
    "賀": "贺", "軽": "轻", "輪": "轮", "農": "农", "辺": "边", "進": "进",
    "遊": "游", "達": "达", "遠": "远", "郷": "乡", "釧": "钏", "鈴": "铃",
    "銚": "铫", "鋸": "锯", "錦": "锦", "鍋": "锅", "鎌": "镰", "鏡": "镜",
    "長": "长", "門": "门", "開": "开", "間": "间", "関": "关", "陸": "陆",
    "陽": "阳", "階": "阶", "隠": "隐", "雲": "云", "霧": "雾", "韮": "韭",
    "頃": "顷", "須": "须", "頓": "顿", "頭": "头", "風": "风", "飛": "飞",
    "飯": "饭", "飾": "饰", "養": "养", "館": "馆", "馬": "马", "駒": "驹",
    "騨": "驒", "魚": "鱼", "鮫": "鲛", "鮭": "鲑", "鯖": "鲭", "鰐": "鳄",
    "鰺": "鲹", "鳥": "鸟", "鳩": "鸠", "鳴": "鸣", "鴨": "鸭", "鴻": "鸿",
    "鶴": "鹤", "鷲": "鹫", "鷹": "鹰", "黒": "黑", "龍": "龙",
})

# Manual kana fallback for the 6 entries missing from localgovjp
EXTRA_KANA = {
    "01695": "しこたんむら",
    "01696": "とまりむら",
    "01697": "るよべつむら",
    "01698": "るべつむら",
    "01699": "しゃなむら",
    "01700": "しべとろむら",
    "39405": "ゆすはらちょう",
}

# Hiragana -> Hepburn Romaji table
DIGRAPHS = {
    "きゃ": "kya", "きゅ": "kyu", "きょ": "kyo",
    "しゃ": "sha", "しゅ": "shu", "しょ": "sho",
    "ちゃ": "cha", "ちゅ": "chu", "ちょ": "cho",
    "にゃ": "nya", "にゅ": "nyu", "にょ": "nyo",
    "ひゃ": "hya", "ひゅ": "hyu", "ひょ": "hyo",
    "みゃ": "mya", "みゅ": "myu", "みょ": "myo",
    "りゃ": "rya", "りゅ": "ryu", "りょ": "ryo",
    "ぎゃ": "gya", "ぎゅ": "gyu", "ぎょ": "gyo",
    "じゃ": "ja",  "じゅ": "ju",  "じょ": "jo",
    "びゃ": "bya", "びゅ": "byu", "びょ": "byo",
    "ぴゃ": "pya", "ぴゅ": "pyu", "ぴょ": "pyo",
    "ふぁ": "fa",  "ふぃ": "fi",  "ふぇ": "fe",  "ふぉ": "fo",
    "てぃ": "ti",  "でぃ": "di",  "うぃ": "wi",  "うぇ": "we",
}
MONOGRAPHS = {
    "あ": "a", "い": "i", "う": "u", "え": "e", "お": "o",
    "か": "ka", "き": "ki", "く": "ku", "け": "ke", "こ": "ko",
    "さ": "sa", "し": "shi", "す": "su", "せ": "se", "そ": "so",
    "た": "ta", "ち": "chi", "つ": "tsu", "て": "te", "と": "to",
    "な": "na", "に": "ni", "ぬ": "nu", "ね": "ne", "の": "no",
    "は": "ha", "ひ": "hi", "ふ": "fu", "へ": "he", "ほ": "ho",
    "ま": "ma", "み": "mi", "む": "mu", "め": "me", "も": "mo",
    "や": "ya", "ゆ": "yu", "よ": "yo",
    "ら": "ra", "り": "ri", "る": "ru", "れ": "re", "ろ": "ro",
    "わ": "wa", "を": "o", "ん": "n",
    "が": "ga", "ぎ": "gi", "ぐ": "gu", "げ": "ge", "ご": "go",
    "ざ": "za", "じ": "ji", "ず": "zu", "ぜ": "ze", "ぞ": "zo",
    "だ": "da", "ぢ": "ji", "づ": "zu", "で": "de", "ど": "do",
    "ば": "ba", "び": "bi", "ぶ": "bu", "べ": "be", "ぼ": "bo",
    "ぱ": "pa", "ぴ": "pi", "ぷ": "pu", "ぺ": "pe", "ぽ": "po",
    "ー": "",
}


def kana_to_romaji(kana: str) -> str:
    # Katakana -> Hiragana if any
    h = []
    for ch in kana:
        code = ord(ch)
        if 0x30A1 <= code <= 0x30F6:
            h.append(chr(code - 0x60))
        else:
            h.append(ch)
    s = "".join(h).replace(" ", "")
    out = []
    i = 0
    while i < len(s):
        ch = s[i]
        if ch == "っ" and i + 1 < len(s):
            nxt = s[i + 1 : i + 3]
            nxt_r = DIGRAPHS.get(nxt) or MONOGRAPHS.get(s[i + 1], "")
            if nxt_r:
                out.append("t" if nxt_r.startswith("ch") else nxt_r[0])
            i += 1
            continue
        if i + 1 < len(s) and s[i : i + 2] in DIGRAPHS:
            out.append(DIGRAPHS[s[i : i + 2]])
            i += 2
            continue
        if ch == "ん":
            if i + 1 < len(s):
                nxt_c = MONOGRAPHS.get(s[i + 1], "")
                if nxt_c and nxt_c[0] in ("a", "i", "u", "e", "o", "y"):
                    out.append("n'")
                else:
                    out.append("n")
            else:
                out.append("n")
            i += 1
            continue
        if ch == "ー" and out:
            i += 1
            continue
        out.append(MONOGRAPHS.get(ch, ch))
        i += 1
    res = "".join(out)
    # Collapse long vowels lightly for readability (ou -> o, oo -> o, uu -> u)
    res = res.replace("ou", "o").replace("oo", "o")
    return res


def format_en_name(ja_name: str, kana: str) -> str:
    # Strip trailing suffix from kana to get stem + English suffix
    suffix_en = ""
    stem_kana = kana
    if ja_name.endswith("市"):
        suffix_en = " City"
        if stem_kana.endswith("し"):
            stem_kana = stem_kana[:-1]
    elif ja_name.endswith("区"):
        suffix_en = " Ward"
        if stem_kana.endswith("く"):
            stem_kana = stem_kana[:-1]
    elif ja_name.endswith("町"):
        suffix_en = " Town"
        if stem_kana.endswith("ちょう"):
            stem_kana = stem_kana[:-3]
        elif stem_kana.endswith("まち"):
            stem_kana = stem_kana[:-2]
    elif ja_name.endswith("村"):
        suffix_en = " Village"
        if stem_kana.endswith("そん"):
            stem_kana = stem_kana[:-2]
        elif stem_kana.endswith("むら"):
            stem_kana = stem_kana[:-2]

    stem = kana_to_romaji(stem_kana)
    if not stem:
        stem = kana_to_romaji(kana)
    # Title case (handle apostrophes like Shin'onsen -> Shin-onsen or Shin'onsen)
    stem = stem[0].upper() + stem[1:] if stem else ja_name
    # Special well-known English spellings
    overrides = {
        "Tokio": "Tokyo",
        "Chuo": "Chuo",
        "Ota": "Ota",
        "Oita": "Oita",
        "Kochi": "Kochi",
        "Kyoto": "Kyoto",
        "Osaka": "Osaka",
        "Kobe": "Kobe",
        "Sapporo": "Sapporo",
        "Yokohama": "Yokohama",
        "Minamiarupusu": "Minami-Alps",
        "Minami-alps": "Minami-Alps",
        "Fujiyoshida": "Fujiyoshida",
        "Fujikawaguchiko": "Fujikawaguchiko",
    }
    stem = overrides.get(stem, stem)
    return f"{stem}{suffix_en}"


def to_zh(ja_name: str) -> str:
    if ja_name in ZH_SPECIAL_NAMES:
        return ZH_SPECIAL_NAMES[ja_name]
    return ja_name.translate(KANJI_TO_ZH)


# --- TopoJSON geometry helpers ---
def merge_topo_geometries(geoms):
    """
    Merge multiple TopoJSON Polygon/MultiPolygon geometries by cancelling opposite shared arcs
    and stitching remaining boundary arcs into closed rings.
    Returns list of polygons, where each polygon is [outer_ring, *hole_rings] of signed arc indices.
    """
    # Collect all oriented directed arcs across all polygons
    directed_edges = {}  # arc_idx -> count? No: track exact signed arc set!
    # In TopoJSON, if an arc i appears positively (+i) and negatively (~i = -i-1),
    # they are internal shared boundaries of adjacent polygons and cancel out!
    # Keep track of multiset of signed arcs:
    arc_counts = defaultdict(int)
    for g in geoms:
        polys = [g["arcs"]] if g["type"] == "Polygon" else g["arcs"]
        for poly in polys:
            for ring in poly:
                for a in ring:
                    opp = ~a
                    if arc_counts[opp] > 0:
                        arc_counts[opp] -= 1
                    else:
                        arc_counts[a] += 1
    remaining = []
    for a, cnt in arc_counts.items():
        for _ in range(cnt):
            remaining.append(a)
    return remaining


def decode_arc_coords(arc_idx, arcs, transform):
    tx, ty = transform["translate"]
    sx, sy = transform["scale"]
    raw = arcs[~arc_idx] if arc_idx < 0 else arcs[arc_idx]
    x = y = 0
    pts = []
    for dx, dy in raw:
        x += dx
        y += dy
        pts.append((x * sx + tx, y * sy + ty))
    if arc_idx < 0:
        pts.reverse()
    return pts


def stitch_arcs_to_rings(signed_arcs, arcs, transform):
    """Stitch remaining directed arcs into closed lon/lat rings."""
    # Pre-decode endpoints to snap cleanly
    decoded = [decode_arc_coords(a, arcs, transform) for a in signed_arcs]
    # Build start_point -> list of indices
    def key(pt):
        return (round(pt[0], 6), round(pt[1], 6))

    by_start = defaultdict(list)
    used = [False] * len(decoded)
    for idx, pts in enumerate(decoded):
        by_start[key(pts[0])].append(idx)

    rings = []
    for start_idx in range(len(decoded)):
        if used[start_idx]:
            continue
        used[start_idx] = True
        ring = list(decoded[start_idx])
        start_k = key(ring[0])
        curr_k = key(ring[-1])
        guard = 0
        while curr_k != start_k and guard < 10000:
            guard += 1
            nxt_list = [j for j in by_start.get(curr_k, []) if not used[j]]
            if not nxt_list:
                break
            j = nxt_list[0]
            used[j] = True
            ring.extend(decoded[j][1:])
            curr_k = key(ring[-1])
        if len(ring) >= 3:
            rings.append(ring)
    return rings


def extract_rings(g, arcs, transform):
    polys = [g["arcs"]] if g["type"] == "Polygon" else g["arcs"]
    rings = []
    for poly in polys:
        for ring_arcs in poly:
            pts = []
            for a in ring_arcs:
                seg = decode_arc_coords(a, arcs, transform)
                if not pts:
                    pts.extend(seg)
                else:
                    pts.extend(seg[1:])
            if len(pts) >= 3:
                rings.append(pts)
    return rings


# --- Map Projection (Mercator + Okinawa & Ogasawara Insets) ---
# Main Japan covers roughly lon 128.5..149.2, lat 30.0..45.6
# Okinawa (pref 47) covers roughly lon 122.9..131.4, lat 24.0..27.9 -> placed in top-left inset
# Ogasawara (13421) covers lon 140.8..154.0, lat 24.2..27.7 -> placed in bottom-right inset
SVG_W = 1000.0
SVG_H = 1050.0


def mercator_raw(lon, lat):
    x = math.radians(lon)
    lat_c = max(-85.0, min(85.0, lat))
    y = math.log(math.tan(math.pi / 4.0 + math.radians(lat_c) / 2.0))
    return x, y


# Compute main Japan Mercator bounds (covering Kyushu 128.6E..Hokkaido+Northern Islands 148.9E, 30.2N..45.6N)
MX0, MY1 = mercator_raw(128.5, 45.75)  # top-left
MX1, MY0 = mercator_raw(149.1, 30.0)   # bottom-right
# Note: in Mercator y increases northward, so SVG y flips: (MY1 - y)
MAIN_SCALE = min((SVG_W - 40) / (MX1 - MX0), (SVG_H - 40) / (MY1 - MY0))
MAIN_OX = (SVG_W - (MX1 - MX0) * MAIN_SCALE) / 2.0
MAIN_OY = (SVG_H - (MY1 - MY0) * MAIN_SCALE) / 2.0


def project_main(lon, lat):
    mx, my = mercator_raw(lon, lat)
    px = MAIN_OX + (mx - MX0) * MAIN_SCALE
    py = MAIN_OY + (MY1 - my) * MAIN_SCALE
    return px, py


# Okinawa inset box: top-left (x: 24..344, y: 24..254)
OK_LON0, OK_LAT1 = 122.8, 28.0
OK_LON1, OK_LAT0 = 131.5, 23.9
OK_MX0, OK_MY1 = mercator_raw(OK_LON0, OK_LAT1)
OK_MX1, OK_MY0 = mercator_raw(OK_LON1, OK_LAT0)
OK_BOX = (24.0, 24.0, 320.0, 210.0)  # x, y, w, h
OK_SCALE = min((OK_BOX[2] - 20) / (OK_MX1 - OK_MX0), (OK_BOX[3] - 20) / (OK_MY1 - OK_MY0))
OK_OX = OK_BOX[0] + (OK_BOX[2] - (OK_MX1 - OK_MX0) * OK_SCALE) / 2.0
OK_OY = OK_BOX[1] + (OK_BOX[3] - (OK_MY1 - OK_MY0) * OK_SCALE) / 2.0


def project_okinawa(lon, lat):
    mx, my = mercator_raw(lon, lat)
    px = OK_OX + (mx - OK_MX0) * OK_SCALE
    py = OK_OY + (OK_MY1 - my) * OK_SCALE
    return px, py


# Ogasawara inset box: bottom-right (x: 800..976, y: 850..1026)
# Note: Ogasawara spans Chichijima/Hahajima (142.1E, 26.6..27.1N) and remote Minamitorishima (154E) / Okinotorishima (136E).
# Focus inset on Chichijima/Hahajima/Iwo area (141.0..142.4E, 24.5..27.8N), and clamp/hide tiny far-east speck or project full 140.8..142.5?
# Let's include 140.8..142.6E, 24.5..27.8N for clean visible Chichijima+Hahajima+Iwo, and shift Minamitorishima/Okinotorishima gracefully if needed.
OG_BOX = (810.0, 860.0, 166.0, 166.0)
OG_MX0, OG_MY1 = mercator_raw(140.7, 27.85)
OG_MX1, OG_MY0 = mercator_raw(142.5, 24.15)
OG_SCALE = min((OG_BOX[2] - 20) / (OG_MX1 - OG_MX0), (OG_BOX[3] - 20) / (OG_MY1 - OG_MY0))
OG_OX = OG_BOX[0] + (OG_BOX[2] - (OG_MX1 - OG_MX0) * OG_SCALE) / 2.0
OG_OY = OG_BOX[1] + (OG_BOX[3] - (OG_MY1 - OG_MY0) * OG_SCALE) / 2.0


def project_ogasawara(lon, lat):
    # Bring extreme Pacific specks (Minamitorishima 153.9E) closer into inset corner if out of range
    if lon > 143.0:
        lon = 142.35
        lat = 24.45
    mx, my = mercator_raw(lon, lat)
    px = OG_OX + (mx - OG_MX0) * OG_SCALE
    py = OG_OY + (OG_MY1 - my) * OG_SCALE
    return px, py


def rings_to_svg_path(rings, projector):
    parts = []
    xs, ys = [], []
    for ring in rings:
        pts = [projector(lon, lat) for lon, lat in ring]
        # Simplify consecutive duplicate rounded points at 0.1px precision
        clean = []
        for px, py in pts:
            rx, ry = round(px, 1), round(py, 1)
            if not clean or clean[-1] != (rx, ry):
                clean.append((rx, ry))
        if len(clean) < 3:
            continue
        # Calculate shoelace area to drop degenerate < 0.02 px^2 slivers
        area = 0.0
        for i in range(len(clean)):
            x1, y1 = clean[i]
            x2, y2 = clean[(i + 1) % len(clean)]
            area += x1 * y2 - x2 * y1
        if abs(area) < 0.02:
            continue
        for rx, ry in clean:
            xs.append(rx)
            ys.append(ry)
        coords = " ".join(f"{x},{y}" for x, y in clean)
        parts.append(f"M{coords}Z")
    if not parts:
        # Fallback: keep largest ring even if small (for tiny island municipalities)
        for ring in rings:
            pts = [(round(projector(lon, lat)[0], 2), round(projector(lon, lat)[1], 2)) for lon, lat in ring]
            if len(pts) >= 3:
                for rx, ry in pts:
                    xs.append(rx)
                    ys.append(ry)
                parts.append("M" + " ".join(f"{x},{y}" for x, y in pts) + "Z")
    bbox = [min(xs), min(ys), max(xs), max(ys)] if xs else [0, 0, 0, 0]
    return " ".join(parts), bbox


def main():
    with open(RAW_TOPO, encoding="utf-8") as f:
        topo = json.load(f)
    with open(LOCALGOV, encoding="utf-8") as f:
        lg_list = json.load(f)

    lg_by_code = {item["lgcode"][:5]: item for item in lg_list if item.get("lgcode")}
    lg_by_pref_city = {(item["pref"], item["city"]): item for item in lg_list}

    arcs = topo["arcs"]
    transform = topo["transform"]
    geoms = topo["objects"]["N03-21_210101"]["geometries"]

    # Group geometries by merged municipality ID
    muni_groups = defaultdict(list)
    muni_meta = {}
    # Also group all geometries by prefecture to build crisp prefecture outline mesh
    pref_geoms = defaultdict(list)

    for g in geoms:
        p = g["properties"]
        code5 = p.get("N03_007")
        if not code5:
            continue  # skip 所属未定地
        pref_ja = p["N03_001"]
        n3 = p.get("N03_003") or ""
        n4 = p.get("N03_004") or ""

        pref_geoms[pref_ja].append(g)

        if n3 in DESIGNATED_CITY_CODES:
            mid = DESIGNATED_CITY_CODES[n3]
            mname_ja = n3
        else:
            mid = code5
            mname_ja = n4

        muni_groups[mid].append(g)
        muni_meta[mid] = (pref_ja, mname_ja)

    print(f"Grouped into {len(muni_groups)} municipalities across {len(pref_geoms)} prefectures")

    municipalities = []
    pref_bboxes = defaultdict(lambda: [1e9, 1e9, -1e9, -1e9])

    for mid, grp in sorted(muni_groups.items()):
        pref_ja, ja_name = muni_meta[mid]
        pref_code, _, pref_zh, pref_en, _ = PREF_BY_JA[pref_ja]

        if len(grp) > 1:
            # Designated city: merge adjacent ward arcs cleanly
            rem_arcs = merge_topo_geometries(grp)
            rings = stitch_arcs_to_rings(rem_arcs, arcs, transform)
        else:
            rings = extract_rings(grp[0], arcs, transform)

        if pref_code == "47":
            proj = project_okinawa
        elif mid == "13421":
            proj = project_ogasawara
        else:
            proj = project_main

        path_d, bbox = rings_to_svg_path(rings, proj)
        if not path_d:
            print(f"WARNING: empty path for {mid} {pref_ja} {ja_name}")
            continue

        # Update prefecture bbox (exclude Ogasawara 13421 from Tokyo's mainland bbox so Tokyo zoom focuses on Tokyo!)
        if mid != "13421":
            pb = pref_bboxes[pref_code]
            pb[0] = min(pb[0], bbox[0])
            pb[1] = min(pb[1], bbox[1])
            pb[2] = max(pb[2], bbox[2])
            pb[3] = max(pb[3], bbox[3])

        # Lookup kana
        lg_item = lg_by_code.get(mid) or lg_by_pref_city.get((pref_ja, ja_name))
        kana = EXTRA_KANA.get(mid) or (lg_item["citykana"] if lg_item else "")
        if not kana:
            print(f"WARNING: missing kana for {mid} {pref_ja} {ja_name}")

        zh_name = to_zh(ja_name)
        en_name = format_en_name(ja_name, kana)

        municipalities.append({
            "id": mid,
            "pref": pref_code,
            "ja": ja_name,
            "zh": zh_name,
            "en": en_name,
            "kana": kana,
            "bbox": bbox,
            "d": path_d,
        })

    # Build dissolved prefecture outlines (using arc cancellation per prefecture!)
    prefectures_out = []
    for pref_code, pref_ja, pref_zh, pref_en, region in PREFECTURES:
        grp = pref_geoms[pref_ja]
        if pref_code == "13":
            # Exclude Ogasawara from mainland Tokyo outline path (it has its own inset; include it separately or keep in grp)
            main_grp = [g for g in grp if g["properties"].get("N03_007") != "13421"]
            rem_arcs = merge_topo_geometries(main_grp)
            rings = stitch_arcs_to_rings(rem_arcs, arcs, transform)
            d_main, _ = rings_to_svg_path(rings, project_main)
            og_grp = [g for g in grp if g["properties"].get("N03_007") == "13421"]
            og_rings = extract_rings(og_grp[0], arcs, transform)
            d_og, _ = rings_to_svg_path(og_rings, project_ogasawara)
            pref_d = f"{d_main} {d_og}".strip()
        else:
            rem_arcs = merge_topo_geometries(grp)
            rings = stitch_arcs_to_rings(rem_arcs, arcs, transform)
            proj = project_okinawa if pref_code == "47" else project_main
            pref_d, _ = rings_to_svg_path(rings, proj)

        # Compute area-weighted mainland label position for the prefecture
        excluded_ids = {"13421", "01695", "01696", "01697", "01698", "01699", "01700"}
        if pref_code == "13":
            # Place Tokyo label at Tokyo 23 special wards center
            pref_munis = [m for m in municipalities if m["pref"] == "13" and m["id"] <= "13123"]
        elif pref_code == "46":
            # Exclude distant southern islands (Amami/Tokara) so Kagoshima label sits on mainland
            pref_munis = [m for m in municipalities if m["pref"] == "46" and m["id"] < "46500"]
        else:
            pref_munis = [m for m in municipalities if m["pref"] == pref_code and m["id"] not in excluded_ids]
        w_sum = 0.0
        wx = 0.0
        wy = 0.0
        for m in pref_munis:
            x0, y0, x1, y1 = m["bbox"]
            area = max(0.01, (x1 - x0) * (y1 - y0))
            w = 1.0 if pref_code == "13" else (area ** 1.35)
            wx += ((x0 + x1) / 2.0) * w
            wy += ((y0 + y1) / 2.0) * w
            w_sum += w
        if w_sum > 0:
            label_pos = [round(wx / w_sum, 1), round(wy / w_sum, 1)]
        else:
            pb = pref_bboxes[pref_code]
            label_pos = [round((pb[0] + pb[2]) / 2.0, 1), round((pb[1] + pb[3]) / 2.0, 1)]

        prefectures_out.append({
            "code": pref_code,
            "region": region,
            "ja": pref_ja,
            "zh": pref_zh,
            "en": pref_en,
            "bbox": pref_bboxes[pref_code],
            "labelPos": label_pos,
            "d": pref_d,
        })

    # Build Shinkansen routes projected to main Japan SVG coordinates
    shinkansen_out = []
    if SHINKANSEN_GEO.exists():
        with open(SHINKANSEN_GEO, encoding="utf-8") as f:
            routes_geo = json.load(f)
        for feat in routes_geo["features"]:
            rid = feat["properties"].get("id", "")
            if rid not in SHINKANSEN_META:
                continue
            g = feat["geometry"]
            lines = [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"]
            parts = []
            for line in lines:
                pts = []
                for lon, lat in line:
                    px, py = project_main(lon, lat)
                    rx, ry = round(px, 1), round(py, 1)
                    if not pts or pts[-1] != (rx, ry):
                        pts.append((rx, ry))
                if len(pts) >= 2:
                    parts.append("M" + " ".join(f"{x},{y}" for x, y in pts))
            if parts:
                ja_r, zh_r, en_r = SHINKANSEN_META[rid]
                shinkansen_out.append({
                    "id": rid,
                    "ja": ja_r,
                    "zh": zh_r,
                    "en": en_r,
                    "d": " ".join(parts),
                })

    output = {
        "meta": {
            "width": SVG_W,
            "height": SVG_H,
            "count": len(municipalities),
            "insets": {
                "okinawa": list(OK_BOX),
                "ogasawara": list(OG_BOX),
            },
            "source": "MLIT National Land Numerical Information (N03) via smartnews-smri/japan-topography",
        },
        "prefectures": prefectures_out,
        "municipalities": municipalities,
        "shinkansen": shinkansen_out,
    }

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, separators=(",", ":"))

    size_mb = OUT_JSON.stat().st_size / (1024 * 1024)
    print(f"Wrote {OUT_JSON} ({size_mb:.2f} MB), {len(municipalities)} municipalities, {len(prefectures_out)} prefectures")


if __name__ == "__main__":
    main()
