// 由 src/data/seed/item-details.json 生成：宝冠军可带道具（champions=true，
// 排除 Mega 石 81 个，剩 92 个）+ 属性增强道具的类型映射。
// 不要手改本文件；种子更新后重新运行：node scripts/gen-champions-items.mjs
// 中文名覆盖（src/data/seed/item-zh-override.json）：roseli-berry、spell-tag。
// 属性增强映射由种子 effect 文本 "...-Type moves do 20% more damage" 解析得到，
// 生成时逐项核对，解析失败会直接报错退出。
// @generated
export interface ChampionsItem {
  /** 英文名（与使用率数据、队伍数据里的道具名一致） */
  en: string
  /** 中文名 */
  zh: string
  /** 拼音（无空格，供搜索用） */
  pinyin: string
  /** 种子里的分类，如 held-items / type-enhancement / choice */
  category: string
  /** 中文风味说明（图鉴种子 flavor） */
  flavor: string
}

/** 宝冠军可带道具（不含 Mega 石），按拼音排序。 */
export const CHAMPIONS_ITEMS: ChampionsItem[] = [
  { en: "White Herb", zh: "白色香草", pinyin: "baisexiangcao", category: "held-items", flavor: "当携带它的宝可梦能力降低时，仅能回到之前的状态１次。" },
  { en: "Shell Bell", zh: "贝壳之铃", pinyin: "beikezhiling", category: "held-items", flavor: "当携带它的宝可梦攻击对手并造成伤害时，能回复少量ＨＰ。" },
  { en: "Tanga Berry", zh: "扁樱果", pinyin: "bianyingguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的虫属性招式攻击时，能令其威力减弱。" },
  { en: "Icy Rock", zh: "冰冷岩石", pinyin: "binglengyanshi", category: "held-items", flavor: "携带它的宝可梦将天气变为下雪的话，下雪的时间就会比平时更长。" },
  { en: "Wise Glasses", zh: "博识眼镜", pinyin: "boshiyanjing", category: "held-items", flavor: "装着很厚镜片的眼镜。携带后，特殊招式的威力就会少量提高。" },
  { en: "Misty Seed", zh: "薄雾种子", pinyin: "bowuzhongzi", category: "held-items", flavor: "让宝可梦携带后，在薄雾场地上使用，特防就会提高。" },
  { en: "Never-Melt Ice", zh: "不融冰", pinyin: "burongbing", category: "type-enhancement", flavor: "能隔绝热量的冰。携带后，冰属性的招式威力就会提高。" },
  { en: "Charti Berry", zh: "草蚕果", pinyin: "caocanguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的岩石属性招式攻击时，能令其威力减弱。" },
  { en: "Damp Rock", zh: "潮湿岩石", pinyin: "chaoshiyanshi", category: "held-items", flavor: "携带它的宝可梦将天气变为下雨的话，下雨的时间就会比平时更长。" },
  { en: "Oran Berry", zh: "橙橙果", pinyin: "chengchengguo", category: "medicine", flavor: "让宝可梦携带后，可以回复１０ＨＰ。" },
  { en: "Heat Rock", zh: "炽热岩石", pinyin: "chireyanshi", category: "held-items", flavor: "携带它的宝可梦让日照变强烈的话，晴天的时间就会比平时更长。" },
  { en: "Leftovers", zh: "吃剩的东西", pinyin: "chishengdedongxi", category: "held-items", flavor: "携带后，宝可梦的ＨＰ会在战斗期间缓缓回复。" },
  { en: "Colbur Berry", zh: "刺耳果", pinyin: "cierguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的恶属性招式攻击时，能令其威力减弱。" },
  { en: "Magnet", zh: "磁铁", pinyin: "citie", category: "type-enhancement", flavor: "强力的磁铁。携带后，电属性的招式威力就会提高。" },
  { en: "Leek", zh: "大葱", pinyin: "dacong", category: "species-specific", flavor: "非常长且坚硬的茎。让大葱鸭携带后，招式会变得容易击中要害。" },
  { en: "Terrain Extender", zh: "大地膜", pinyin: "dadimo", category: "held-items", flavor: "当携带它的宝可梦利用招式或特性展开场地时，场地的持续时间会比平时更长。" },
  { en: "Big Root", zh: "大根茎", pinyin: "dagenjing", category: "held-items", flavor: "携带后，吸取ＨＰ的招式可以比平时更多地回复自己的ＨＰ。" },
  { en: "Expert Belt", zh: "达人带", pinyin: "darendai", category: "held-items", flavor: "用惯了的黑色带子。携带后，效果绝佳时的招式威力就会少量提高。" },
  { en: "Chilan Berry", zh: "灯浆果", pinyin: "dengjiangguo", category: "type-protection", flavor: "让宝可梦携带后，在受到一般属性招式攻击时，能令其威力减弱。" },
  { en: "Light Ball", zh: "电气球", pinyin: "dianqiqiu", category: "species-specific", flavor: "让皮卡丘携带后，攻击和特攻就会提高的神奇之球。" },
  { en: "Electric Seed", zh: "电气种子", pinyin: "dianqizhongzi", category: "held-items", flavor: "让宝可梦携带后，在电气场地上使用，防御就会提高。" },
  { en: "Zoom Lens", zh: "对焦镜", pinyin: "duijiaojing", category: "held-items", flavor: "当携带它的宝可梦比对手行动迟缓时，招式会变得容易命中。" },
  { en: "Poison Barb", zh: "毒针", pinyin: "duzhen", category: "type-enhancement", flavor: "有毒的小针。携带后，毒属性的招式威力就会提高。" },
  { en: "Yache Berry", zh: "番荔果", pinyin: "fanliguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的冰属性招式攻击时，能令其威力减弱。" },
  { en: "Kasib Berry", zh: "佛柑果", pinyin: "foganguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的幽灵属性招式攻击时，能令其威力减弱。" },
  { en: "Payapa Berry", zh: "福禄果", pinyin: "fuluguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的超能力属性招式攻击时，能令其威力减弱。" },
  { en: "Bright Powder", zh: "光粉", pinyin: "guangfen", category: "held-items", flavor: "闪闪发光的粉末。携带后，光芒会迷惑对手，从而使其招式变得不容易命中。" },
  { en: "Wide Lens", zh: "广角镜", pinyin: "guangjiaojing", category: "held-items", flavor: "能放大观看物体的镜片。携带后，招式的命中率就会少量提高。" },
  { en: "Light Clay", zh: "光之黏土", pinyin: "guangzhiniantu", category: "held-items", flavor: "当携带它的宝可梦使出光墙或反射壁时，效果会比平时持续得更长。" },
  { en: "Black Belt", zh: "黑带", pinyin: "heidai", category: "type-enhancement", flavor: "能振作精神的带子。携带后，格斗属性的招式威力就会提高。" },
  { en: "Iron Ball", zh: "黑色铁球", pinyin: "heisetieqiu", category: "bad-held-items", flavor: "携带后，速度会降低。飞行属性以及飘浮宝可梦会被地面招式击中。" },
  { en: "Black Glasses", zh: "黑色眼镜", pinyin: "heiseyanjing", category: "type-enhancement", flavor: "看上去很奇怪的眼镜。携带后，恶属性的招式威力就会提高。" },
  { en: "Red Card", zh: "红牌", pinyin: "hongpai", category: "held-items", flavor: "有着神奇力量的卡片。携带后，能让对自己造成伤害的对手退场。" },
  { en: "Flame Orb", zh: "火焰宝珠", pinyin: "huoyanbaozhu", category: "bad-held-items", flavor: "触碰后会放出热量的神奇宝珠。携带后，在战斗时会变成灼伤状态。" },
  { en: "Choice Band", zh: "讲究头带", pinyin: "jiangjiutoudai", category: "choice", flavor: "有点讲究的头带。虽然携带后攻击会提高，但只能使出相同的招式。" },
  { en: "Choice Scarf", zh: "讲究围巾", pinyin: "jiangjiuweijin", category: "choice", flavor: "有点讲究的围巾。虽然携带后速度会提高，但只能使出相同的招式。" },
  { en: "Choice Specs", zh: "讲究眼镜", pinyin: "jiangjiuyanjing", category: "choice", flavor: "有点讲究的眼镜。虽然携带后特攻会提高，但只能使出相同的招式。" },
  { en: "Scope Lens", zh: "焦点镜", pinyin: "jiaodianjing", category: "held-items", flavor: "能看见弱点的镜片。携带它的宝可梦的招式会变得容易击中要害。" },
  { en: "Metronome", zh: "节拍器", pinyin: "jiepaiqi", category: "held-items", flavor: "携带后，连续使出相同招式时，威力就会提高。不再使出相同招式时，威力就会复原。" },
  { en: "Binding Band", zh: "紧绑束带", pinyin: "jinbangshudai", category: "held-items", flavor: "能增强绑紧招式的束带。携带后，绑紧招式的威力会变强。" },
  { en: "Psychic Seed", zh: "精神种子", pinyin: "jingshenzhongzi", category: "held-items", flavor: "让宝可梦携带后，在精神场地上使用，特防就会提高。" },
  { en: "Metal Coat", zh: "金属膜", pinyin: "jinshumo", category: "type-enhancement", flavor: "特殊的金属膜。携带后，钢属性的招式威力就会提高。" },
  { en: "Toxic Orb", zh: "剧毒宝珠", pinyin: "judubaozhu", category: "bad-held-items", flavor: "触碰后会放出毒的神奇宝珠。携带后，在战斗时会变成剧毒状态。" },
  { en: "Coba Berry", zh: "棱瓜果", pinyin: "lengguaguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的飞行属性招式攻击时，能令其威力减弱。" },
  { en: "Chople Berry", zh: "莲蒲果", pinyin: "lianpuguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的格斗属性招式攻击时，能令其威力减弱。" },
  { en: "Muscle Band", zh: "力量头带", pinyin: "liliangtoudai", category: "held-items", flavor: "力如泉涌的头带。携带后，物理招式的威力就会少量提高。" },
  { en: "Aspear Berry", zh: "利木果", pinyin: "limuguo", category: "medicine", flavor: "让宝可梦携带后，可以治愈冰冻。" },
  { en: "Chesto Berry", zh: "零余果", pinyin: "lingyuguo", category: "medicine", flavor: "让宝可梦携带后，可以治愈睡眠。" },
  { en: "Dragon Fang", zh: "龙之牙", pinyin: "longzhiya", category: "type-enhancement", flavor: "坚硬锐利的牙齿。携带后，龙属性的招式威力就会提高。" },
  { en: "Roseli Berry", zh: "洛玫果", pinyin: "luomeiguo", category: "type-protection", flavor: "" },
  { en: "Rindo Berry", zh: "罗子果", pinyin: "luoziguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的草属性招式攻击时，能令其威力减弱。" },
  { en: "Shed Shell", zh: "美丽空壳", pinyin: "meilikongke", category: "held-items", flavor: "结实坚硬的空壳。携带它的宝可梦必定可以和后备的宝可梦进行替换。" },
  { en: "Haban Berry", zh: "莓榴果", pinyin: "meiliuguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的龙属性招式攻击时，能令其威力减弱。" },
  { en: "Rawst Berry", zh: "莓莓果", pinyin: "meimeiguo", category: "medicine", flavor: "让宝可梦携带后，可以治愈灼伤。" },
  { en: "Mirror Herb", zh: "模仿香草", pinyin: "mofangxiangcao", category: "held-items", flavor: "携带它的宝可梦仅有１次机会可以在对手提高能力时，对其进行模仿并提高同样的能力。" },
  { en: "Charcoal", zh: "木炭", pinyin: "mutan", category: "type-enhancement", flavor: "焚烧用的燃料。携带后，火属性的招式威力就会提高。" },
  { en: "Lum Berry", zh: "木子果", pinyin: "muziguo", category: "medicine", flavor: "让宝可梦携带后，可以治愈所有异常状态。" },
  { en: "Leppa Berry", zh: "苹野果", pinyin: "pingyeguo", category: "medicine", flavor: "让宝可梦携带后，可以回复１０ＰＰ。" },
  { en: "Babiri Berry", zh: "霹霹果", pinyin: "pipiguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的钢属性招式攻击时，能令其威力减弱。" },
  { en: "Passho Berry", zh: "千香果", pinyin: "qianxiangguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的水属性招式攻击时，能令其威力减弱。" },
  { en: "Occa Berry", zh: "巧可果", pinyin: "qiaokeguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的火属性招式攻击时，能令其威力减弱。" },
  { en: "Miracle Seed", zh: "奇迹种子", pinyin: "qijizhongzi", category: "type-enhancement", flavor: "孕育生命的种子。携带后，草属性的招式威力就会提高。" },
  { en: "Grassy Seed", zh: "青草种子", pinyin: "qingcaozhongzi", category: "held-items", flavor: "让宝可梦携带后，在青草场地上使用，防御就会提高。" },
  { en: "Air Balloon", zh: "气球", pinyin: "qiqiu", category: "held-items", flavor: "让宝可梦携带后，宝可梦会浮在空中。受到攻击就会破裂。" },
  { en: "Focus Sash", zh: "气势披带", pinyin: "qishipidai", category: "held-items", flavor: "携带后，在ＨＰ全满时，即便受到可能会导致昏厥的招式，也能仅以１ＨＰ撑过去１次。" },
  { en: "Focus Band", zh: "气势头带", pinyin: "qishitoudai", category: "held-items", flavor: "携带后，即便受到可能会导致昏厥的招式，有时也能仅以１ＨＰ撑过去。" },
  { en: "Soft Sand", zh: "柔软沙子", pinyin: "rouruanshazi", category: "type-enhancement", flavor: "手感细腻的沙子。携带后，地面属性的招式威力就会提高。" },
  { en: "Sharp Beak", zh: "锐利鸟嘴", pinyin: "ruiliniaozui", category: "type-enhancement", flavor: "又长又尖的鸟嘴。携带后，飞行属性的招式威力就会提高。" },
  { en: "Weakness Policy", zh: "弱点保险", pinyin: "ruodianbaoxian", category: "held-items", flavor: "被针对弱点时，攻击和特攻就会大幅提高。" },
  { en: "Smooth Rock", zh: "沙沙岩石", pinyin: "shashayanshi", category: "held-items", flavor: "携带它的宝可梦刮起沙暴的话，沙暴的时间就会比平时更长。" },
  { en: "Life Orb", zh: "生命宝珠", pinyin: "shengmingbaozhu", category: "held-items", flavor: "携带后，虽然每次攻击时ＨＰ少量减少，但招式的威力会提高。" },
  { en: "Mystic Water", zh: "神秘水滴", pinyin: "shenmishuidi", category: "type-enhancement", flavor: "水滴形状的宝石。携带后，水属性的招式威力就会提高。" },
  { en: "Persim Berry", zh: "柿仔果", pinyin: "shizaiguo", category: "medicine", flavor: "让宝可梦携带后，可以治愈混乱。" },
  { en: "Silk Scarf", zh: "丝绸围巾", pinyin: "sichouweijin", category: "type-enhancement", flavor: "手感不错的围巾。携带后，一般属性的招式威力就会提高。" },
  { en: "Pecha Berry", zh: "桃桃果", pinyin: "taotaoguo", category: "medicine", flavor: "让宝可梦携带后，可以治愈中毒。" },
  { en: "Eject Button", zh: "逃脱按键", pinyin: "taotuoanjian", category: "held-items", flavor: "携带它的宝可梦如果受到招式的伤害，就能逃脱战斗，并和同行的其他宝可梦进行替换。" },
  { en: "Kebia Berry", zh: "通通果", pinyin: "tongtongguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的毒属性招式攻击时，能令其威力减弱。" },
  { en: "Assault Vest", zh: "突击背心", pinyin: "tujibeixin", category: "held-items", flavor: "会变得富有攻击性的背心。虽然携带后特防会提高，但会无法使出变化招式。" },
  { en: "Rocky Helmet", zh: "凸凸头盔", pinyin: "tututoukui", category: "held-items", flavor: "让宝可梦携带后，能对触碰到自己的对手造成伤害。" },
  { en: "King’s Rock", zh: "王者之证", pinyin: "wangzhezhizheng", category: "held-items", flavor: "携带后进行攻击，在造成伤害时，有时会让对手畏缩。" },
  { en: "Twisted Spoon", zh: "弯曲的汤匙", pinyin: "wanqudetangchi", category: "type-enhancement", flavor: "注入了念力的汤匙。携带后，超能力属性的招式威力就会提高。" },
  { en: "Sitrus Berry", zh: "文柚果", pinyin: "wenyouguo", category: "medicine", flavor: "让宝可梦携带后，可以回复少量ＨＰ。" },
  { en: "Quick Claw", zh: "先制之爪", pinyin: "xianzhizhizhua", category: "held-items", flavor: "又轻又尖锐的爪子。携带后，有时能比对手先一步行动。" },
  { en: "Mental Herb", zh: "心灵香草", pinyin: "xinlingxiangcao", category: "held-items", flavor: "当携带它的宝可梦无法自由使出招式时，仅会回复１次。" },
  { en: "Fairy Feather", zh: "妖精之羽", pinyin: "yaojingzhiyu", category: "held-items", flavor: "接触到光后就会微微发光的羽毛。携带后，妖精属性的招式威力就会提高。" },
  { en: "Shuca Berry", zh: "腰木果", pinyin: "yaomuguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的地面属性招式攻击时，能令其威力减弱。" },
  { en: "Normal Gem", zh: "一般宝石", pinyin: "yibanbaoshi", category: "jewels", flavor: "一般属性的宝石。携带后，一般属性的招式威力仅会增强１次。" },
  { en: "Silver Powder", zh: "银粉", pinyin: "yinfen", category: "type-enhancement", flavor: "散发着银色光辉的粉末。携带后，虫属性的招式威力就会提高。" },
  { en: "Hard Stone", zh: "硬石头", pinyin: "yingshitou", category: "type-enhancement", flavor: "绝对不会裂开的石头。携带后，岩石属性的招式威力就会提高。" },
  { en: "Cheri Berry", zh: "樱子果", pinyin: "yingziguo", category: "medicine", flavor: "让宝可梦携带后，可以治愈麻痹。" },
  { en: "Spell Tag", zh: "诅咒之符", pinyin: "zhouzhouzhifu", category: "type-enhancement", flavor: "古怪可怕的咒符。携带后，幽灵属性的招式威力就会提高。" },
  { en: "Wacan Berry", zh: "烛木果", pinyin: "zhumuguo", category: "type-protection", flavor: "让宝可梦携带后，在受到效果绝佳的电属性招式攻击时，能令其威力减弱。" },
]

/** 属性增强道具：英文名 → 提升的属性（小写英文属性名）。招式属性对得上时威力 ×1.2。 */
export const TYPE_BOOST_ITEMS: Record<string, string> = {
  "Never-Melt Ice": "ice",
  "Magnet": "electric",
  "Poison Barb": "poison",
  "Black Belt": "fighting",
  "Black Glasses": "dark",
  "Metal Coat": "steel",
  "Dragon Fang": "dragon",
  "Charcoal": "fire",
  "Miracle Seed": "grass",
  "Soft Sand": "ground",
  "Sharp Beak": "flying",
  "Mystic Water": "water",
  "Silk Scarf": "normal",
  "Twisted Spoon": "psychic",
  "Silver Powder": "bug",
  "Hard Stone": "rock",
  "Spell Tag": "ghost",
}
