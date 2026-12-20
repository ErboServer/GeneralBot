import argparse
import json
import os
import re
import sys
import zipfile
from pathlib import Path

CATEGORY_MAP = {
    "country": ("建国・国家・経済", ["建国", "国家", "国", "村", "外交", "同盟", "敵対", "領土", "区画", "税", "通貨", "文明レベル", "国民", "選挙", "送金", "ショップ"]),
    "factory": ("工業・生産設備", ["工業", "機械", "製造", "加工", "採掘機", "金属加工", "石油", "リサイクル", "発電", "動力", "製糸", "エネルギー"]),
    "nature": ("農業・料理・自然", ["農業", "作物", "栽培", "料理", "食料", "魚", "釣り", "動物", "水分", "ジューサー", "製粉", "発酵", "蒸発"]),
    "guns": ("銃・装備", ["銃", "マガジン", "弾薬", "装備", "武器", "銃作業台"]),
    "jets": ("乗り物・航空機", ["乗り物", "戦闘機", "爆撃機", "偵察機", "ミサイル", "魚雷", "車両"]),
    "train": ("鉄道", ["鉄道", "列車", "車両", "連結", "運転", "バッテリー"]),
    "festival": ("イベント・文明開化祭", ["文明開化祭", "受付", "チェックイン", "クエスト", "パビリオン", "投票", "開化ポイント", "基金", "ランキング"]),
    "gatcha": ("ガチャ", ["ガチャ", "チケット", "排出", "確率", "景品"]),
    "user": ("プレイヤー向け機能", ["プレイヤー", "ユーザー"]),
    "transfer": ("サーバー間転送", ["資源サーバー", "転送", "アイテム同期", "サーバー移動"]),
    "contest": ("コンテスト", ["建築コンテスト", "参加申請", "グループ", "審査", "採点"]),
    "announcements": ("お知らせ", ["お知らせ", "イベント", "施設紹介"]),
    "tips": ("ヒント・案内", ["ヒント", "案内", "初心者", "チュートリアル"]),
    "ban": ("管理・BAN", ["BAN", "禁止", "管理", "処罰", "プレイヤー管理", "期限", "永久BAN", "解除"]),
    "logs": ("ログ", ["ログ", "記録", "履歴"]),
    "discords": ("Discord連携", ["Discord", "通知", "参加", "退出", "死亡通知"]),
}

FEATURE_OVERVIEWS = [
    {
        "title": "サーバー全体の機能概要",
        "category": "サーバー概要",
        "keywords": ["キノキノ鯖", "サーバー", "機能", "一覧", "建国", "経済", "工業", "農業", "料理", "鉄道", "イベント", "ガチャ", "文明レベル"],
        "content": "このナレッジは、添付されたキノキノ鯖アドオンZIPのソースコードを索引化したもの。ビヘイビアーパックのmanifestは1.0.1、リソースパックmanifestは1.0.91、最小エンジンバージョンは1.21.120。scripts/index.jsから読み込まれている機能として、国家・建国・文明レベル・外交・領土・税・経済・ショップ・職業・ログインボーナス・ミッション、チュートリアル、資源サーバー転送、保護地区、チェスト保護、農業・作物・水分、料理・製粉・ジューサー、複数の工業機械、銃システム、車両・航空機・ミサイル・魚雷、ガチャ、プレイヤープロフィール・図鑑・二つ名、配布所、プレイヤーコンパス、お知らせ、Discord通知、鉄道、文明開化祭などが確認できる。機能の詳細・条件・数値は個別の実装ファイルを検索して回答すること。パックにファイルが存在するだけで、現在のサーバー設定で有効・公開中・利用可能だとは断定しない。参照: behavior/kinokino/scripts/index.js, behavior/kinokino/manifest.json, resource/kinokino/manifest.json",
        "source": "generated:overview"
    },
    {
        "title": "初心者向けサバイバル開始手順",
        "category": "チュートリアル",
        "keywords": ["初心者", "始め方", "チュートリアル", "火打石", "砂利", "火打石の欠片", "簡易作業台", "粘土瓶", "水", "黒鉄"],
        "content": "チュートリアルの実装では、まずロビー外で砂利を壊して火打石を入手する。火打石を手に持って石などをクリックして砕くと火打石の欠片を得て、火打石系ツール作成に使う。原木から簡易作業台を準備し、粘土を3つ集めて簡易作業台で粘土瓶を作る。火打石のツルハシで丸石を集め、かまどを作る。かまどで粘土瓶を加熱し、水を汲んだ後に再度かまどで煮沸し、煮沸した水を飲む。加工機では火打石インゴットや釘などを加工する。黒鉄は鉄インゴットを溶鉱炉で焼いて作り、かまど・燻製機では作れないと案内されている。黒鉄は黒刀作成と文明レベルアップグレードに使うと案内される。操作案内の詳細は /tutorial、コマンド確認は /helps、ルール確認は /showrule とゲーム内メッセージに記載。参照: behavior/kinokino/scripts/tutorial.js, behavior/kinokino/scripts/tips/config.js, behavior/kinokino/scripts/index.js",
        "source": "generated:tutorial"
    },
    {
        "title": "建国・国家・外交・領土・文明レベル",
        "category": "建国・国家・経済",
        "keywords": ["国", "国家", "建国", "村", "ムラ", "カントリー", "国民", "文明レベル", "外交", "同盟", "敵対", "領土", "侵略", "区画", "州", "平和主義", "選挙", "税", "国家予算", "独自通貨"],
        "content": "国家機能の実装には、国・村の作成、参加申請と承認、国民管理、カントリーホームとサブホーム、権限設定、外交（同盟・敵対）、平和主義、国家予算、独自通貨・通貨レート、送金、国際補助、職業支援、各種税（定期税・働き税・死税・買い物税など）、国家体制・選挙関連、王命効果、領土の取得・放棄、区画（州・県・市・区など）設定、宣戦布告・侵略・降伏などがコード上にある。国の画面を開く入口として /se、他プレイヤーが参加申請を送る案内として /shows がソース内に記載されている。文明レベルアップは国の設定画面から必要アイテムを使う案内がある。領土取得や戦争には権限・平和主義・時間帯・クールダウン等の条件チェックがあるため、質問された条件は該当する実装ソースを確認して説明する。参照: behavior/kinokino/scripts/country/countries.js, country/terrtory.js, country/permission_filters.js, country/permissons.js, country/election.js, country/taxs.js, country/upgread.js, scripts/index.js",
        "source": "generated:country"
    },
    {
        "title": "経済・通貨・ショップ・職業",
        "category": "建国・国家・経済",
        "keywords": ["経済", "お金", "通貨", "送金", "ショップ", "特売", "プレイヤーショップ", "野菜買取", "職業", "採掘士", "農家", "牧場民", "建築士", "漁師", "きこり"],
        "content": "経済関連にはプレイヤー間送金、国ごとの独自通貨・レート換算、国家予算、通常ショップ（建築素材・モブドロップ・食料・鉱石・自然・レアアイテム・スポーンエッグ）、特売ショップ、プレイヤーショップの出品・購入・取り消し、野菜買取所が確認できる。職業選択コードでは採掘士・農家・牧場民・建築士・素潜り漁師・土堀屋・砂掘屋・ネザーラック堀屋・きこりの9種類が定義され、行動内容に応じた報酬処理が実装されている。例として採掘士は石系ブロック・鉱石の採掘、農家は作物収穫、牧場民は家畜の討伐、建築士はブロック設置、素潜り漁師は水生生物、きこりは原木の破壊などが報酬条件。職業は選択時に他の職業タグを外す実装がある。職業の熟練度・レベル制度については、このZIP内の職業コードからは確認できないため、存在を断定しない。参照: behavior/kinokino/scripts/country/money.js, shop.js, supershop.js, playershop.js, vegetablesell.js, jobs.js",
        "source": "generated:economy"
    },
    {
        "title": "工業・生産機械",
        "category": "工業・生産設備",
        "keywords": ["工業", "機械", "加工機", "製造", "採掘機", "金属加工機", "製糸機", "石油採掘機", "石油", "蒸発器", "酸化槽", "シードプレス機", "リサイクル機", "太陽光発電機", "動力錬成機", "バッテリー", "エネルギー"],
        "content": "工業関連の読み込み対象には採掘機、金属加工機、製糸機、石油採掘機、石油化学設備、リサイクル機、太陽光発電機、動力錬成機などがある。料理・農業系の設備として料理機械、製粉機、ジューサー、蒸発器、酸化槽（画面表示では発酵槽とも表記）、シードプレス機（植物油脂採取機）がある。複数の機械UIにはバッテリー投入、エネルギー表示、素材投入、稼働開始・停止、機械名変更などの処理が見られる。ただし、全機械が同一仕様ではない。必要素材・処理時間・生成数・エネルギー値は機械別ソース・レシピを確認する。参照: behavior/kinokino/scripts/index.js, scripts/factory/, scripts/nature/cooking/",
        "source": "generated:industry"
    },
    {
        "title": "農業・料理・水分・生き物",
        "category": "農業・料理・自然",
        "keywords": ["農業", "作物", "栽培", "植物", "料理", "食材", "魚", "魚取り", "動物", "水分", "脱水", "料理図鑑", "ジューサー", "製粉機"],
        "content": "自然・生活系コードには複数の作物ブロック、栽培処理、樹木、魚の捕獲、水分ゲージと脱水状態、料理・食料効果、料理機械、製粉機、ジューサー、料理図鑑がある。食材・料理の例として米、おにぎり、味噌、団子、ラーメン系食材、ジュース類、豆腐、醤油などのアイテム定義やレシピが存在する。動物・水生生物のエンティティとドロップテーブルも含まれる。入手方法・成長条件・調理手順は、該当する植物・魚・料理・レシピファイルの記述を根拠に答える。参照: behavior/kinokino/scripts/nature/, behavior/kinokino/recipes/, behavior/kinokino/entities/animals/, resource/kinokino/texts/ja_JP.lang",
        "source": "generated:nature"
    },
    {
        "title": "文明開化祭2026大博覧会",
        "category": "イベント・文明開化祭",
        "keywords": ["文明開化祭", "大博覧会", "イベント", "本日の受付", "チェックイン", "クエスト", "パビリオン", "投票", "開化ポイント", "開化基金", "ランキング", "記念バッジ"],
        "content": "文明開化祭2026大博覧会の実装コードには、イベント本部メニュー、参加者データ、日次受付（チェックイン）、連続日数等の日次処理、開化クエスト、進捗記録と報酬受取、パビリオン一覧・詳細・訪問スタンプ、パビリオン投票、ランキング、開化商店、開化基金への寄付・進捗、節目報酬、開催開始・終了処理、運営メニューがある。config.jsには採掘・建築・討伐・巡礼のクエスト例と報酬候補が定義される。祭典が現在開催中かどうか、残り時間、参加可能かは実行時データに依存するため、コードに機能があることと現在開催中であることを区別する。参照: behavior/kinokino/scripts/festival/main.js, festival/model.js, festival/config.js, festival/store.js, festival/bridge.js",
        "source": "generated:festival"
    },
    {
        "title": "鉄道・車両・資源サーバー転送",
        "category": "乗り物・交通",
        "keywords": ["鉄道", "列車", "連結", "解結", "運転", "燃料", "エネルギー", "車両", "資源サーバー", "転送", "サーバー移動"],
        "content": "鉄道コードには車両の運転、編成の連結・解結、進行方向の切替、速度制御、カーブでの速度制限、バッテリーによるエネルギー補充、アナウンス、ドアや警笛などのアクションが含まれる。車・トラクター・戦闘機・爆撃機・偵察機等の車両関連スクリプトも読み込まれる。資源サーバー一覧には資源サーバー1（建国機能なし・PVPあり・ハード）と資源サーバー2（建国機能なし・PVPなし・ピースフル）の説明がコードにある。サーバー間転送はプレイヤーデータ・アイテムの同期処理を持つが、シュルカーボックスやバンドル内アイテムの移動制限が明記される。接続先や現在の稼働状況は実行時情報として扱う。参照: behavior/kinokino/scripts/train/main.js, factory/cars/car.js, factory/tracter/main.js, jets/, transfer/servers.js",
        "source": "generated:transport"
    },
    {
        "title": "ガチャ・プレイヤー機能・配布所",
        "category": "プレイヤー向け機能",
        "keywords": ["ガチャ", "恒常ガチャ", "レアガチャ", "二つ名ガチャ", "記念ガチャ", "プロフィール", "二つ名", "料理図鑑", "チェスト保護", "配布所", "プレイヤーコンパス"],
        "content": "ガチャコードには恒常ガチャ、レアガチャ、二つ名ガチャ、文明開化祭2026記念ガチャ等のメニューや抽選処理がある。消費アイテム・排出物・確率はガチャ実装の設定を確認して説明する。プレイヤー機能にはプロフィール・説明・アイコン、二つ名、料理図鑑、チェスト保護と共有者管理、プレイヤーコンパス、文明レベル別支援物資などの配布所がある。配布物は対象レベル・国家所属・受け取り済み判定などの条件が設定されている場合がある。参照: behavior/kinokino/scripts/gatcha/main.js, user/players.js, user/picturebook.js, user/protect_chest.js, user/distribution_spot.js, playercompass/playercompass.js",
        "source": "generated:player"
    },
    {
        "title": "ルール・保護地区・BAN・管理",
        "category": "ルール・管理",
        "keywords": ["ルール", "利用規約", "禁止", "BAN", "永久BAN", "期限", "保護地区", "保護", "権限", "チート", "PVP", "戦争"],
        "content": "ルール実装では、迷惑行為・過度な暴言・個人情報の無断公開、無断PVP、平和主義国への戦争行為、盗み、アイテム増殖、不具合悪用、チートや不正クライアント、意図的な負荷発生などを禁止する説明がある。建築トラップ作成等に必要な場合のシードマップ利用例外が記載される箇所もある。保護地区では一部操作や攻撃が制限される。チェスト保護は所有者と共有者を管理する。BANフォームでは期間を日数として入力し、1以上の正の整数以外は拒否される。期限日時を保存し、定期処理で期限後にBANデータを削除する。現行コードには永久BAN・無期限を選択するUIや分岐は確認できない。参照: behavior/kinokino/scripts/ban.js, behavior/kinokino/scripts/discords/bans.js, behavior/kinokino/scripts/rule.js, behavior/kinokino/scripts/rules.js",
        "source": "generated:rules"
    }
]

VANILLA_NAMES = {
    "minecraft:planks": "木材",
    "minecraft:stick": "棒",
    "minecraft:iron_ingot": "鉄インゴット",
    "minecraft:gold_ingot": "金インゴット",
    "minecraft:copper_ingot": "銅インゴット",
    "minecraft:diamond": "ダイヤモンド",
    "minecraft:coal": "石炭",
    "minecraft:flint": "火打石",
    "minecraft:gravel": "砂利",
    "minecraft:clay_ball": "粘土玉",
    "minecraft:wheat": "小麦",
    "minecraft:glass": "ガラス",
    "minecraft:stone": "石",
    "minecraft:cobblestone": "丸石",
    "minecraft:water_bucket": "水入りバケツ",
}


def read_input(source):
    source_path = Path(source)
    if source_path.is_dir():
        for root, _, files in os.walk(source_path):
            for filename in files:
                full = Path(root) / filename
                yield full.relative_to(source_path).as_posix(), full.read_bytes()
        return
    if not source_path.is_file() or source_path.suffix.lower() != ".zip":
        raise ValueError("アドオンZIPまたは展開済みフォルダーを指定してください。")
    with zipfile.ZipFile(source_path) as archive:
        for name in archive.namelist():
            if name.endswith("/"):
                continue
            parts = Path(name).parts
            relative = Path(*parts[1:]).as_posix() if len(parts) > 1 else parts[0]
            yield relative, archive.read(name)


def decode(data):
    for encoding in ("utf-8-sig", "utf-8", "cp932"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            pass
    return data.decode("utf-8", errors="replace")


def parse_lang(text):
    result = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        result[key.strip()] = value.strip()
    return result


def localized_name(identifier, lang):
    namespace, sep, name = identifier.partition(":")
    if not sep:
        name = identifier
        namespace = "erbo"
    keys = [
        f"item.{namespace}:{name}",
        f"tile.{namespace}:{name}.name",
        f"entity.{namespace}:{name}.name",
    ]
    for key in keys:
        if key in lang:
            return lang[key]
    if identifier in VANILLA_NAMES:
        return VANILLA_NAMES[identifier]
    return name.replace("_", " ")


def clean_source(text):
    text = re.sub(r"(?i)(Bearer\s+)[A-Za-z0-9._~+/=-]+", r"\1[REDACTED]", text)
    text = re.sub(r"(?i)(api[_-]?key|token|secret|password)(\s*[:=]\s*[\"']?)[A-Za-z0-9._~+/=-]{12,}", r"\1\2[REDACTED]", text)
    text = re.sub(r"https?://[^\s\"'`]+", "[external-url-redacted]", text)
    return text


def add_doc(docs, title, category, keywords, content, source, kind, priority=0):
    content = str(content).strip()
    if not content:
        return
    docs.append({
        "id": f"d{len(docs) + 1}",
        "title": str(title)[:180],
        "category": str(category)[:80],
        "keywords": list(dict.fromkeys(str(x) for x in keywords if x))[:100],
        "content": content[:4800],
        "source": str(source)[:400],
        "kind": kind,
        "priority": int(priority)
    })


def category_for(path):
    lower = path.lower()
    if "scripts/" in lower:
        segment = lower.split("scripts/", 1)[1].split("/", 1)[0]
    elif "/recipes/" in lower:
        segment = lower.split("/recipes/", 1)[1].split("/", 1)[0]
    elif "/items/" in lower:
        segment = "items"
    elif "/blocks/" in lower:
        segment = "blocks"
    elif "/entities/" in lower:
        segment = "entities"
    else:
        segment = ""
    if segment in CATEGORY_MAP:
        return CATEGORY_MAP[segment]
    if segment.endswith(".js") and segment[:-3] in CATEGORY_MAP:
        return CATEGORY_MAP[segment[:-3]]
    if segment == "recipes":
        return ("レシピ・クラフト", ["レシピ", "クラフト", "素材", "作り方"])
    if segment == "guns":
        return CATEGORY_MAP["guns"]
    if segment in ("items", "blocks", "entities"):
        return ("アイテム・ブロック・エンティティ", ["アイテム", "ブロック", "エンティティ", "ID", "名前"])
    return ("アドオン仕様", ["アドオン", "仕様", "実装"])


def make_script_docs(docs, path, text):
    category, base_keywords = category_for(path)
    relative = path.split("scripts/", 1)[-1]
    name = Path(relative).as_posix()
    clean = clean_source(text)
    function_names = []
    patterns = [r"(?:async\s+)?function\s+([\w$]+)\s*\(", r"(?:const|let)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>", r"export\s+(?:async\s+)?function\s+([\w$]+)"]
    for pattern in patterns:
        function_names.extend(re.findall(pattern, clean))
    function_names = list(dict.fromkeys(function_names))[:120]
    jp_strings = re.findall(r"[\"'`]([^\"'`\n]{2,180})[\"'`]", clean)
    jp_strings = [x for x in dict.fromkeys(jp_strings) if re.search(r"[ぁ-んァ-ヶ一-龠]", x)]
    module_stem = Path(name).stem
    module_keywords = base_keywords + [name, module_stem, module_stem.replace("_", " ")]
    if module_stem == "ban":
        module_keywords.extend(["BAN期限", "永久BAN", "一時BAN", "日数", "解除日時", "自動解除"])
    summary = [f"モジュール: {name}", f"分類: {category}"]
    if module_stem == "ban":
        summary.append("BAN処理の要点: プレイヤー名・期間・理由を入力する。期間はparseIntで日数として読み取り、1以上でなければ拒否する。解除日時は現在時刻に日数×24時間を加算して保存する。定期処理で期限到達後にBANデータを削除する。現行フォームに永久BAN・無期限を選ぶ分岐は見当たらない。")
    if function_names:
        summary.append("関数・処理名: " + ", ".join(function_names))
    if jp_strings:
        summary.append("画面表示・メッセージ・選択肢: " + " / ".join(jp_strings[:100]))
    add_doc(docs, f"{category} / {name} の機能索引", category, module_keywords + function_names[:40], "\n".join(summary), path, "script_summary", 2)
    if "discords/" in path or "database.js" in path:
        clean = re.sub(r"(?is)(authorization|access[_-]?token|api[_-]?key|secret)[^\n]{0,180}", "[認証情報を含む可能性があるため省略]", clean)
    chunk_size = 2400
    overlap = 220
    start = 0
    chunk_index = 1
    while start < len(clean):
        end = min(start + chunk_size, len(clean))
        if end < len(clean):
            newline = clean.rfind("\n", start + int(chunk_size * 0.65), end)
            if newline > start:
                end = newline
        chunk = clean[start:end].strip()
        if chunk:
            add_doc(docs, f"{category} / {name} ソース断片 {chunk_index}", category, base_keywords + [name], chunk, path, "source_chunk", 0)
            chunk_index += 1
        if end >= len(clean):
            break
        start = max(end - overlap, start + 1)


def collect_recipe_ingredients(value):
    found = []
    if isinstance(value, dict):
        if "item" in value:
            item_id = str(value["item"])
            count = value.get("count")
            found.append((item_id, count))
        if "tag" in value:
            found.append((f"タグ:{value['tag']}", None))
        for key, child in value.items():
            if key not in ("item", "count", "tag"):
                found.extend(collect_recipe_ingredients(child))
    elif isinstance(value, list):
        for child in value:
            found.extend(collect_recipe_ingredients(child))
    return found


def make_recipe_doc(docs, path, text, lang):
    try:
        data = json.loads(text)
    except Exception:
        return
    def find_recipe(obj):
        if not isinstance(obj, dict):
            return None
        for key in ("minecraft:recipe_shaped", "minecraft:recipe_shapeless", "minecraft:recipe_furnace", "minecraft:recipe_brewing_container", "minecraft:recipe_brewing_mix"):
            if isinstance(obj.get(key), dict):
                return key, obj[key]
        return None
    parsed = find_recipe(data)
    if not parsed:
        return
    recipe_type, recipe = parsed
    identifier = recipe.get("description", {}).get("identifier", Path(path).stem)
    result_data = recipe.get("result", {})
    result_id = result_data.get("item", "不明") if isinstance(result_data, dict) else str(result_data)
    result_count = result_data.get("count", 1) if isinstance(result_data, dict) else 1
    result_name = localized_name(result_id, lang)
    ingredients = collect_recipe_ingredients(recipe.get("key", recipe.get("ingredients", {})))
    seen = set()
    ingredient_lines = []
    for item_id, count in ingredients:
        signature = (item_id, count)
        if signature in seen:
            continue
        seen.add(signature)
        if item_id.startswith("タグ:"):
            display = item_id
        else:
            display = f"{localized_name(item_id, lang)} ({item_id})"
        if count:
            display += f" x{count}"
        ingredient_lines.append(display)
    pattern = recipe.get("pattern")
    details = [f"レシピ形式: {recipe_type}", f"識別子: {identifier}", f"完成品: {result_name} ({result_id}) x{result_count}"]
    if ingredient_lines:
        details.append("材料候補: " + "、".join(ingredient_lines))
    if pattern:
        details.append("配置パターン: " + " / ".join(pattern))
    if recipe.get("tags"):
        details.append("使用タグ: " + ", ".join(recipe["tags"]))
    if recipe.get("unlock"):
        details.append("解放条件データ: " + json.dumps(recipe["unlock"], ensure_ascii=False))
    category, keywords = category_for(path)
    add_doc(docs, f"レシピ: {result_name}", category, keywords + [result_name, result_id, identifier, Path(path).stem], "\n".join(details), path, "recipe", 3)


def make_definition_doc(docs, path, text, lang):
    try:
        data = json.loads(text)
    except Exception:
        return
    identifiers = []
    def walk(obj):
        if isinstance(obj, dict):
            for key, value in obj.items():
                if key == "identifier" and isinstance(value, str):
                    identifiers.append(value)
                else:
                    walk(value)
        elif isinstance(obj, list):
            for value in obj:
                walk(value)
    walk(data)
    identifier = identifiers[0] if identifiers else Path(path).stem
    name = localized_name(identifier, lang)
    important = []
    for key in ("minecraft:food", "minecraft:durability", "minecraft:wearable", "minecraft:cooldown", "minecraft:use_animation", "minecraft:damage", "minecraft:entity", "minecraft:projectile", "minecraft:interact_button"):
        value = data.get("minecraft:item", {}).get("components", {}).get(key)
        if value is not None:
            important.append(f"{key}: {json.dumps(value, ensure_ascii=False)}")
    category, keywords = category_for(path)
    content = f"名称: {name}\nID: {identifier}\n定義ファイル: {path}"
    if important:
        content += "\n関連コンポーネント:\n" + "\n".join(important)
    add_doc(docs, f"定義: {name}", category, keywords + [name, identifier, Path(path).stem], content, path, "definition", 1)


def make_generic_json_doc(docs, path, text):
    if "/loot_tables/" not in path and "/functions/" not in path:
        return
    category, keywords = category_for(path)
    add_doc(docs, f"データ定義: {Path(path).stem}", category, keywords + [Path(path).stem], clean_source(text)[:3500], path, "data_definition", 0)


def create_knowledge(source, output):
    files = list(read_input(source))
    text_files = {path: decode(data) for path, data in files if path.endswith((".js", ".json", ".lang", ".mcfunction", ".md", ".txt"))}
    ja_lang = {}
    en_lang = {}
    for path, text in text_files.items():
        if path.endswith("ja_JP.lang"):
            ja_lang.update(parse_lang(text))
        elif path.endswith("en_US.lang"):
            en_lang.update(parse_lang(text))
    lang = dict(en_lang)
    lang.update(ja_lang)
    docs = []
    for entry in FEATURE_OVERVIEWS:
        add_doc(docs, entry["title"], entry["category"], entry["keywords"], entry["content"], entry["source"], "overview", 10)
    index_path = "behavior/kinokino/scripts/index.js"
    active_scripts = set()
    pending_scripts = [index_path] if index_path in text_files else []
    while pending_scripts:
        current = pending_scripts.pop()
        if current in active_scripts or current not in text_files:
            continue
        active_scripts.add(current)
        source_text = text_files[current]
        for import_target in re.findall(r"import\s+(?:[^\"']*?\s+from\s+)?[\"']([^\"']+)[\"']", source_text):
            if not import_target.startswith("."):
                continue
            candidate = Path(current).parent.joinpath(import_target).as_posix()
            candidates = [candidate, candidate + ".js", str(Path(candidate) / "index.js")]
            for resolved in candidates:
                resolved = str(Path(resolved))
                if resolved in text_files and resolved.endswith(".js"):
                    pending_scripts.append(resolved)
                    break
    manifests = []
    for path, text in text_files.items():
        if path.endswith("manifest.json"):
            try:
                data = json.loads(text)
                head = data.get("header", {})
                manifests.append(f"{path}: {head.get('name')} バージョン {'.'.join(map(str, head.get('version', [])))} 最小エンジン {'.'.join(map(str, head.get('min_engine_version', [])))}")
            except Exception:
                pass
    if manifests:
        add_doc(docs, "アドオンのバージョン情報", "アドオン仕様", ["バージョン", "manifest", "Minecraft", "必要バージョン"], "\n".join(manifests), "behavior/kinokino/manifest.json, resource/kinokino/manifest.json", "metadata", 5)
    if index_path in text_files:
        imports = sorted(active_scripts)
        add_doc(docs, "実際に読み込まれるスクリプト一覧", "アドオン構成", ["実装", "読み込み", "機能", "index.js", "モジュール"], "scripts/index.js から直接または間接的に読み込まれるスクリプト:\n" + "\n".join(imports), index_path, "module_index", 7)
    for path, text in sorted(text_files.items()):
        if path == index_path:
            pass
        elif "/scripts/" in path and path.endswith(".js") and path in active_scripts:
            make_script_docs(docs, path, text)
        elif "/recipes/" in path and path.endswith(".json"):
            make_recipe_doc(docs, path, text, lang)
        elif any(folder in path for folder in ("/items/", "/blocks/", "/entities/")) and path.endswith(".json"):
            make_definition_doc(docs, path, text, lang)
        else:
            make_generic_json_doc(docs, path, text)
        if path.endswith(".mcfunction"):
            category, keywords = category_for(path)
            add_doc(docs, f"ゲーム内関数: {Path(path).stem}", category, keywords + [Path(path).stem], text[:3500], path, "function", 1)
    for group in ("item", "tile", "entity"):
        entries = [(k, v) for k, v in lang.items() if k.startswith(group + ".") and not k.startswith("item.spawn_egg.")]
        chunk_size = 90
        for start in range(0, len(entries), chunk_size):
            chunk = entries[start:start + chunk_size]
            lines = [f"{key} = {value}" for key, value in chunk]
            add_doc(docs, f"日本語名称一覧: {group} {start // chunk_size + 1}", "アイテム・ブロック・エンティティ", ["日本語名", "アイテム", "ブロック", "エンティティ", "ID"] + [v for _, v in chunk], "\n".join(lines), "resource/kinokino/texts/ja_JP.lang", "language", 1)
    output_path = Path(output)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schemaVersion": 1,
        "generatedAt": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat(),
        "sourceName": Path(source).name,
        "sourceFileCount": len(files),
        "activeScriptCount": len(active_scripts),
        "documentCount": len(docs),
        "documents": docs
    }
    output_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Indexed {len(docs)} documents from {len(files)} addon files -> {output_path} ({output_path.stat().st_size:,} bytes)")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("addon", help="キノキノ鯖アドオンのZIPまたは展開済みフォルダー")
    parser.add_argument("--output", default="knowledge/kinokino.json")
    args = parser.parse_args()
    create_knowledge(args.addon, args.output)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"ナレッジ生成に失敗しました: {error}", file=sys.stderr)
        sys.exit(1)
