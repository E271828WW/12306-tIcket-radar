(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.TicketRadarCommon = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const OFFICIAL_QUERY_PAGE = "https://kyfw.12306.cn/otn/leftTicket/init";
  const STATION_SCRIPT_URL =
    "https://kyfw.12306.cn/otn/resources/js/framework/station_name.js";

  const SEAT_DEFS = [
    { key: "second", label: "二等座", index: 31 },
    { key: "first", label: "一等座", index: 32 },
    { key: "business", label: "商务座", index: 33 },
    { key: "noSeat", label: "无座", index: 27 },
    { key: "dynamicSleeper", label: "动卧", index: 34 },
    { key: "softSleeper", label: "软卧", index: 24 },
    { key: "hardSleeper", label: "硬卧", index: 29 },
    { key: "hardSeat", label: "硬座", index: 30 },
    { key: "specialSeat", label: "特等座", index: 26 },
    { key: "softSeat", label: "软座", index: 25 },
    { key: "deluxeSoftSleeper", label: "高级软卧", index: 21 }
  ];

  const DEFAULT_CONFIG = {
    from: "北京南",
    to: "上海虹桥",
    fromRegion: "all",
    toRegion: "all",
    ticketType: "adult",
    date: "",
    trainType: "highspeed",
    trainFilter: "",
    seats: ["二等座", "一等座", "商务座", "无座"],
    intervalSec: 20,
    minRemaining: 1,
    autoOpen: true,
    sound: true,
    notify: true,
    stopAfterMatch: true,
    directPurchase: false,
    autoSubmitOrder: false,
    passengerNames: "",
    directPurchaseAgree: false
  };

  const BUILTIN_STATIONS = [
    ["北京", "BJP", "beijing", "bj"],
    ["北京南", "VNP", "beijingnan", "bjn"],
    ["北京西", "BXP", "beijingxi", "bjx"],
    ["北京北", "VAP", "beijingbei", "bjb"],
    ["上海", "SHH", "shanghai", "sh"],
    ["上海虹桥", "AOH", "shanghaihongqiao", "shhq"],
    ["上海南", "SNH", "shanghainan", "shn"],
    ["广州", "GZQ", "guangzhou", "gz"],
    ["广州南", "IZQ", "guangzhounan", "gzn"],
    ["广州东", "GGQ", "guangzhoudong", "gzd"],
    ["深圳", "SZQ", "shenzhen", "sz"],
    ["深圳北", "IOQ", "shenzhenbei", "szb"],
    ["深圳东", "BJQ", "shenzhendong", "szd"],
    ["福田", "NZQ", "futian", "ft"],
    ["杭州", "HZH", "hangzhou", "hz"],
    ["杭州东", "HGH", "hangzhoudong", "hzd"],
    ["南京", "NJH", "nanjing", "nj"],
    ["南京南", "NKH", "nanjingnan", "njn"],
    ["苏州", "SZH", "suzhou", "sz"],
    ["苏州北", "OHH", "suzhoubei", "szb"],
    ["无锡", "WXH", "wuxi", "wx"],
    ["无锡东", "WGH", "wuxidong", "wxd"],
    ["常州", "CZH", "changzhou", "cz"],
    ["常州北", "EOH", "changzhoubei", "czb"],
    ["天津", "TJP", "tianjin", "tj"],
    ["天津西", "TXP", "tianjinxi", "tjx"],
    ["天津南", "TIP", "tianjinnan", "tjn"],
    ["重庆", "CQW", "chongqing", "cq"],
    ["重庆北", "CUW", "chongqingbei", "cqb"],
    ["重庆西", "CXW", "chongqingxi", "cqx"],
    ["成都", "CDW", "chengdu", "cd"],
    ["成都东", "ICW", "chengdudong", "cdd"],
    ["成都南", "CNW", "chengdunan", "cdn"],
    ["武汉", "WHN", "wuhan", "wh"],
    ["汉口", "HKN", "hankou", "hk"],
    ["武昌", "WCN", "wuchang", "wc"],
    ["西安", "XAN", "xian", "xa"],
    ["西安北", "EAY", "xianbei", "xab"],
    ["郑州", "ZZF", "zhengzhou", "zz"],
    ["郑州东", "ZAF", "zhengzhoudong", "zzd"],
    ["长沙", "CSQ", "changsha", "cs"],
    ["长沙南", "CWQ", "changshanan", "csn"],
    ["济南", "JNK", "jinan", "jn"],
    ["济南西", "JGK", "jinanxi", "jnx"],
    ["青岛", "QDK", "qingdao", "qd"],
    ["青岛北", "QHK", "qingdaobei", "qdb"],
    ["厦门", "XMS", "xiamen", "xm"],
    ["厦门北", "XKS", "xiamenbei", "xmb"],
    ["福州", "FZS", "fuzhou", "fz"],
    ["福州南", "FYS", "fuzhounan", "fzn"],
    ["宁波", "NGH", "ningbo", "nb"],
    ["合肥", "HFH", "hefei", "hf"],
    ["合肥南", "ENH", "hefeinan", "hfn"],
    ["石家庄", "SJP", "shijiazhuang", "sjz"],
    ["太原", "TYV", "taiyuan", "ty"],
    ["太原南", "TNV", "taiyuannan", "tyn"],
    ["沈阳", "SYT", "shenyang", "sy"],
    ["沈阳北", "SBT", "shenyangbei", "syb"],
    ["大连", "DLT", "dalian", "dl"],
    ["大连北", "DFT", "dalianbei", "dlb"],
    ["哈尔滨", "HBB", "haerbin", "heb"],
    ["哈尔滨西", "HXB", "haerbinxi", "hebx"],
    ["长春", "CCT", "changchun", "cc"],
    ["长春西", "CRT", "changchunxi", "ccx"],
    ["昆明", "KMM", "kunming", "km"],
    ["昆明南", "KOM", "kunmingnan", "kmn"],
    ["贵阳", "GIW", "guiyang", "gy"],
    ["贵阳北", "KVW", "guiyangbei", "gyb"],
    ["南宁", "NNZ", "nanning", "nn"],
    ["南宁东", "NFZ", "nanningdong", "nnd"],
    ["兰州", "LZJ", "lanzhou", "lz"],
    ["兰州西", "LAJ", "lanzhouxi", "lzx"],
    ["乌鲁木齐", "WMR", "wulumuqi", "wlmq"],
    ["南昌", "NCG", "nanchang", "nc"],
    ["南昌西", "NXG", "nanchangxi", "ncx"],
    ["徐州", "XCH", "xuzhou", "xz"],
    ["徐州东", "XUH", "xuzhoudong", "xzd"],
    ["温州", "RZH", "wenzhou", "wz"],
    ["温州南", "VRH", "wenzhounan", "wzn"],
    ["珠海", "ZHQ", "zhuhai", "zh"]
  ].map(function (item, index) {
    return {
      name: item[0],
      code: item[1],
      pinyin: item[2],
      short: item[3],
      index: index
    };
  });

  const REGION_DEFS = [
    { id: "all", label: "全部地区", stationNames: [] },
    {
      id: "north",
      label: "华北",
      stationNames: "北京 北京南 北京西 北京北 北京丰台 北京朝阳 北京清河 天津 天津西 天津南 天津北 石家庄 石家庄北 保定 保定东 唐山 唐山北 秦皇岛 北戴河 邯郸 邯郸东 邢台 邢台东 沧州 沧州西 廊坊 廊坊北 衡水 衡水北 张家口 张家口南 承德 承德南 太原 太原南 大同 大同南 朔州 忻州 忻州西 阳泉 阳泉北 晋中 榆次 长治 长治东 晋城 晋城东 临汾 临汾西 运城 运城北 呼和浩特 呼和浩特东 包头 包头东 鄂尔多斯 赤峰 通辽 呼伦贝尔 海拉尔 乌兰察布 集宁南 乌海 巴彦淖尔 临河".split(" ")
    },
    {
      id: "northeast",
      label: "东北",
      stationNames: "沈阳 沈阳北 沈阳南 大连 大连北 鞍山 鞍山西 抚顺 抚顺北 本溪 丹东 锦州 锦州南 营口 营口东 阜新 辽阳 盘锦 盘锦北 铁岭 铁岭西 朝阳 葫芦岛 葫芦岛北 长春 长春西 吉林 四平 四平东 辽源 通化 白山 松原 白城 延吉 延吉西 哈尔滨 哈尔滨西 哈尔滨北 哈尔滨东 齐齐哈尔 齐齐哈尔南 鸡西 鹤岗 双鸭山 大庆 大庆西 伊春 佳木斯 七台河 牡丹江 黑河 绥化 加格达奇".split(" ")
    },
    {
      id: "east",
      label: "华东",
      stationNames: "上海 上海虹桥 上海南 上海西 南京 南京南 苏州 苏州北 苏州园区 苏州新区 无锡 无锡东 无锡新区 常州 常州北 徐州 徐州东 南通 南通西 连云港 连云港东 淮安 淮安东 盐城 盐城北 扬州 扬州东 镇江 泰州 宿迁 杭州 杭州东 杭州西 杭州南 宁波 宁波东 温州 温州南 嘉兴 嘉兴南 湖州 绍兴 绍兴北 金华 金华南 衢州 舟山 台州 台州西 丽水 合肥 合肥南 芜湖 芜湖南 蚌埠 蚌埠南 淮南 淮南东 马鞍山 马鞍山东 淮北 铜陵 安庆 黄山 黄山北 滁州 阜阳 阜阳西 宿州 宿州东 六安 亳州 池州 宣城 福州 福州南 厦门 厦门北 莆田 三明 三明北 泉州 漳州 南平 南平市 龙岩 宁德 南昌 南昌西 九江 景德镇 景德镇北 萍乡 萍乡北 新余 新余北 鹰潭 鹰潭北 赣州 赣州西 吉安 吉安西 宜春 抚州 上饶 济南 济南西 济南东 青岛 青岛北 青岛西 淄博 枣庄 东营 烟台 烟台南 潍坊 潍坊北 济宁 济宁北 泰安 威海 威海北 日照 日照西 临沂 临沂北 德州 德州东 聊城 滨州 菏泽 菏泽东".split(" ")
    },
    {
      id: "central",
      label: "华中",
      stationNames: "郑州 郑州东 郑州西 开封 开封北 洛阳 洛阳龙门 平顶山 平顶山西 安阳 安阳东 鹤壁 鹤壁东 新乡 新乡东 焦作 濮阳 濮阳东 许昌 许昌东 漯河 三门峡 三门峡南 南阳 南阳东 商丘 信阳 信阳东 周口 周口东 驻马店 驻马店西 武汉 汉口 武昌 武汉东 黄石 黄石北 十堰 十堰东 宜昌 宜昌东 襄阳 襄阳东 鄂州 荆门 孝感 孝感北 荆州 黄冈 黄冈东 咸宁 咸宁北 随州 恩施 长沙 长沙南 株洲 株洲西 湘潭 湘潭北 衡阳 衡阳东 邵阳 岳阳 岳阳东 常德 张家界 张家界西 益阳 郴州 郴州西 永州 怀化 怀化南 娄底 吉首 吉首东".split(" ")
    },
    {
      id: "south",
      label: "华南",
      stationNames: "广州 广州南 广州东 广州北 广州白云 深圳 深圳北 深圳东 福田 光明城 珠海 珠海北 汕头 潮汕 佛山西 顺德 东莞 东莞南 中山 中山北 江门 江门东 湛江 湛江西 茂名 肇庆 肇庆东 惠州 惠州北 梅州 梅州西 汕尾 河源 河源东 阳江 清远 韶关 云浮 云浮东 南宁 南宁东 柳州 桂林 桂林北 桂林西 梧州 梧州南 北海 防城港 防城港北 钦州 钦州东 贵港 玉林 百色 贺州 河池 河池西 来宾 来宾北 崇左 崇左南 海口 海口东 三亚 儋州 琼海".split(" ")
    },
    {
      id: "southwest",
      label: "西南",
      stationNames: "重庆 重庆北 重庆西 重庆东 沙坪坝 成都 成都东 成都南 成都西 自贡 攀枝花 攀枝花南 泸州 德阳 绵阳 广元 遂宁 内江 内江北 乐山 南充 南充北 眉山 眉山东 宜宾 宜宾西 广安 达州 雅安 巴中 资阳 资阳北 茂县 西昌 西昌西 贵阳 贵阳北 贵阳东 六盘水 遵义 安顺 安顺西 毕节 铜仁 兴义 凯里 凯里南 都匀 都匀东 昆明 昆明南 曲靖 曲靖北 玉溪 保山 昭通 丽江 普洱 临沧 楚雄 蒙自 文山 西双版纳 大理 芒市 香格里拉 拉萨 日喀则 林芝 山南 昌都".split(" ")
    },
    {
      id: "northwest",
      label: "西北",
      stationNames: "西安 西安北 西安西 铜川 宝鸡 宝鸡南 咸阳 咸阳西 渭南 渭南北 延安 汉中 榆林 安康 商洛 兰州 兰州西 兰州东 嘉峪关 金昌 白银 天水 天水南 武威 武威东 张掖 张掖西 平凉 酒泉 酒泉南 庆阳 定西 陇南 临夏 合作 西宁 海东 格尔木 银川 石嘴山 吴忠 固原 中卫 中卫南 乌鲁木齐 乌鲁木齐南 吐鲁番 吐鲁番北 哈密 昌吉 博乐 库尔勒 阿克苏 阿图什 喀什 和田 伊宁 塔城 阿勒泰 克拉玛依 石河子".split(" ")
    }
  ];
  const REGION_STATION_SETS = new Map(
    REGION_DEFS.map(function (region) {
      return [region.id, new Set(region.stationNames)];
    })
  );

  function pad2(value) {
    return String(value).padStart(2, "0");
  }

  function formatDateInput(date) {
    return (
      date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate())
    );
  }

  function addDays(date, days) {
    const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    copy.setDate(copy.getDate() + days);
    return copy;
  }

  function normalizeDate(value) {
    const text = String(value || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
      return text;
    }
    if (/^\d{8}$/.test(text)) {
      return text.slice(0, 4) + "-" + text.slice(4, 6) + "-" + text.slice(6, 8);
    }
    return "";
  }

  function normalizeStationInput(value) {
    return String(value || "")
      .trim()
      .replace(/\s+/g, "")
      .replace(/站$/, function (match, offset, whole) {
        return whole.length > 2 && /[\u4e00-\u9fff]/.test(whole) ? "" : match;
      });
  }

  function normalizeRegionId(value) {
    const id = String(value || "").trim();
    return REGION_DEFS.some(function (region) { return region.id === id; }) ? id : "all";
  }

  function normalizeTicketType(value) {
    return value === "student" ? "student" : "adult";
  }

  function purposeCodeForTicketType(value) {
    return normalizeTicketType(value) === "student" ? "0X00" : "ADULT";
  }

  function normalizePassengerNames(value) {
    const names = String(value || "")
      .split(/[,\s，、;；\n]+/)
      .map(function (name) {
        return name.trim().slice(0, 30);
      })
      .filter(Boolean);
    return Array.from(new Set(names)).slice(0, 10).join(", ");
  }

  function filterStationsByRegion(stations, regionId) {
    const normalizedRegion = normalizeRegionId(regionId);
    const list = Array.isArray(stations) ? stations : [];
    if (normalizedRegion === "all") {
      return list.slice();
    }
    const names = REGION_STATION_SETS.get(normalizedRegion) || new Set();
    return list.filter(function (station) {
      return station && names.has(station.name);
    });
  }

  function regionContainsStation(input, regionId, stations) {
    const normalizedRegion = normalizeRegionId(regionId);
    if (normalizedRegion === "all") {
      return true;
    }
    const names = REGION_STATION_SETS.get(normalizedRegion) || new Set();
    const original = String(input || "").trim();
    if (!original) {
      return true;
    }
    const normalized = normalizeStationInput(original);
    if (names.has(normalized) || names.has(normalized + "站")) {
      return true;
    }
    const upper = normalized.toUpperCase();
    const lower = normalized.toLowerCase();
    const list = Array.isArray(stations) ? stations : [];
    const found = list.find(function (station) {
      if (!station) {
        return false;
      }
      return (
        String(station.code || "").toUpperCase() === upper ||
        String(station.pinyin || "").toLowerCase() === lower ||
        String(station.short || "").toLowerCase() === lower
      );
    });
    return Boolean(found && names.has(found.name));
  }

  function normalizeConfig(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    const hasOwn = function (key) {
      return Object.prototype.hasOwnProperty.call(source, key);
    };
    const seatLabels = new Set(SEAT_DEFS.map(function (seat) { return seat.label; }));
    const seats = Array.isArray(source.seats)
      ? source.seats.filter(function (seat) { return seatLabels.has(seat); })
      : DEFAULT_CONFIG.seats.slice();

    return {
      from: normalizeStationInput(hasOwn("from") ? source.from : DEFAULT_CONFIG.from),
      to: normalizeStationInput(hasOwn("to") ? source.to : DEFAULT_CONFIG.to),
      fromRegion: normalizeRegionId(hasOwn("fromRegion") ? source.fromRegion : DEFAULT_CONFIG.fromRegion),
      toRegion: normalizeRegionId(hasOwn("toRegion") ? source.toRegion : DEFAULT_CONFIG.toRegion),
      ticketType: normalizeTicketType(
        hasOwn("ticketType") ? source.ticketType : DEFAULT_CONFIG.ticketType
      ),
      date: normalizeDate(source.date) || DEFAULT_CONFIG.date,
      trainType: ["highspeed", "all", "g", "dg"].includes(source.trainType)
        ? source.trainType
        : DEFAULT_CONFIG.trainType,
      trainFilter: String(source.trainFilter || "")
        .toUpperCase()
        .replace(/次/g, "")
        .replace(/[，、;\n]+/g, ",")
        .replace(/\s+/g, ",")
        .replace(/,+/g, ",")
        .replace(/^,|,$/g, ""),
      seats: Array.from(new Set(seats)),
      intervalSec: Math.min(120, Math.max(10, Number(source.intervalSec) || DEFAULT_CONFIG.intervalSec)),
      minRemaining: Math.min(20, Math.max(1, Number(source.minRemaining) || 1)),
      autoOpen: source.autoOpen !== false,
      sound: source.sound !== false,
      notify: source.notify !== false,
      stopAfterMatch: source.stopAfterMatch !== false,
      directPurchase: source.directPurchase === true,
      autoSubmitOrder: source.autoSubmitOrder === true,
      passengerNames: normalizePassengerNames(source.passengerNames),
      directPurchaseAgree: source.directPurchaseAgree === true
    };
  }

  function configSignature(raw) {
    return JSON.stringify(normalizeConfig(raw));
  }

  function parseStationScript(text) {
    const result = [];
    const seen = new Set();
    String(text || "")
      .split("@")
      .slice(1)
      .forEach(function (chunk, index) {
        const clean = chunk.replace(/['";\s]+$/g, "");
        const fields = clean.split("|");
        if (fields.length < 5) {
          return;
        }
        const shortFields = fields.slice(4);
        const short = shortFields.join("|").replace(/['";]+$/g, "");
        const station = {
          name: fields[1].trim(),
          code: fields[2].trim().toUpperCase(),
          pinyin: fields[3].trim().toLowerCase(),
          short: short.trim().toLowerCase(),
          index: index
        };
        if (!station.name || !/^[A-Z]{3,5}$/.test(station.code) || seen.has(station.name)) {
          return;
        }
        seen.add(station.name);
        result.push(station);
      });
    return result;
  }

  function parseTicketRow(raw) {
    if (typeof raw !== "string") {
      return null;
    }
    const fields = raw.split("|");
    if (fields.length < 35) {
      return null;
    }
    const seats = {};
    SEAT_DEFS.forEach(function (seat) {
      seats[seat.label] = String(fields[seat.index] == null ? "" : fields[seat.index]).trim();
    });
    const code = String(fields[3] || "").trim().toUpperCase();
    if (!/^[A-Z0-9]+$/.test(code)) {
      return null;
    }
    return {
      code: code,
      trainNo: String(fields[2] || "").trim(),
      fromCode: String(fields[6] || "").trim(),
      toCode: String(fields[7] || "").trim(),
      startTime: String(fields[8] || "").trim(),
      arriveTime: String(fields[9] || "").trim(),
      duration: String(fields[10] || "").trim(),
      canBuy: String(fields[11] || "").trim(),
      date: String(fields[13] || "").trim(),
      seats: seats
    };
  }

  function seatAvailability(value) {
    const text = String(value == null ? "" : value).trim();
    if (/^\d+$/.test(text)) {
      const count = Number(text);
      return { available: count > 0, count: count, label: count > 0 ? count + " 张" : "售罄" };
    }
    if (text === "有" || text === "充足" || text === "有票") {
      return { available: true, count: 99, label: "有票" };
    }
    return { available: false, count: 0, label: "售罄" };
  }

  function parseTrainFilter(value) {
    const list = String(value || "")
      .toUpperCase()
      .split(/[,\s，、;；]+/)
      .map(function (item) {
        return item.replace(/次$/g, "").trim();
      })
      .filter(Boolean);
    return Array.from(new Set(list));
  }

  function matchesTrainType(code, trainType) {
    if (trainType === "all") {
      return true;
    }
    if (trainType === "g") {
      return /^G/.test(code);
    }
    if (trainType === "dg") {
      return /^[DG]/.test(code);
    }
    return /^[GDC]/.test(code);
  }

  function chooseSeat(train, seatLabels, minRemaining) {
    const preferred = seatLabels.length
      ? seatLabels
      : SEAT_DEFS.map(function (seat) { return seat.label; });
    for (let i = 0; i < preferred.length; i += 1) {
      const label = preferred[i];
      if (!Object.prototype.hasOwnProperty.call(train.seats, label)) {
        continue;
      }
      const availability = seatAvailability(train.seats[label]);
      if (availability.available && availability.count >= minRemaining) {
        return {
          label: label,
          priority: i,
          count: availability.count,
          display: availability.label,
          raw: train.seats[label]
        };
      }
    }
    return null;
  }

  function analyzeTicketRows(rows, rawConfig) {
    const config = normalizeConfig(rawConfig);
    const whitelist = parseTrainFilter(config.trainFilter);
    const parsed = (Array.isArray(rows) ? rows : [])
      .map(parseTicketRow)
      .filter(Boolean);
    const typeMatched = parsed.filter(function (train) {
      return matchesTrainType(train.code, config.trainType);
    });
    const candidates = [];

    typeMatched.forEach(function (train) {
      let trainPriority = 0;
      if (whitelist.length) {
        const index = whitelist.indexOf(train.code);
        if (index < 0) {
          return;
        }
        trainPriority = index;
      }
      const seat = chooseSeat(train, config.seats, config.minRemaining);
      if (!seat) {
        return;
      }
      const departureMinutes = timeToMinutes(train.startTime);
      candidates.push({
        match: {
          code: train.code,
          trainNo: train.trainNo,
          fromCode: train.fromCode,
          toCode: train.toCode,
          startTime: train.startTime,
          arriveTime: train.arriveTime,
          duration: train.duration,
          seat: seat.label,
          seatDisplay: seat.display,
          seatCount: seat.count,
          rawSeats: train.seats,
          canBuy: train.canBuy,
          matchedAt: Date.now()
        },
        rank: [trainPriority, seat.priority, departureMinutes, train.code]
      });
    });

    candidates.sort(function (a, b) {
      for (let i = 0; i < a.rank.length; i += 1) {
        if (a.rank[i] < b.rank[i]) {
          return -1;
        }
        if (a.rank[i] > b.rank[i]) {
          return 1;
        }
      }
      return 0;
    });

    return {
      totalScanned: parsed.length,
      typeMatched: typeMatched.length,
      candidates: candidates.map(function (item) { return item.match; }),
      match: candidates.length ? candidates[0].match : null
    };
  }

  function timeToMinutes(value) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || ""));
    return match ? Number(match[1]) * 60 + Number(match[2]) : 9999;
  }

  function formatDuration(value) {
    const text = String(value || "").trim();
    const match = /^(\d{1,2}):(\d{2})$/.exec(text);
    if (!match) {
      return text || "--";
    }
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    return (hours ? hours + "小时" : "") + (minutes ? minutes + "分" : hours ? "" : "0分");
  }

  function formatClock(timestamp) {
    if (!timestamp) {
      return "--";
    }
    const date = new Date(timestamp);
    return pad2(date.getHours()) + ":" + pad2(date.getMinutes()) + ":" + pad2(date.getSeconds());
  }

  function officialQueryUrl(config, stations) {
    const normalized = normalizeConfig(config);
    const params = [
      "linktypeid=dc",
      "fs=" + encodeURIComponent((stations && stations.from ? stations.from : normalized.from) + "," + ((stations && stations.fromCode) || "")),
      "ts=" + encodeURIComponent((stations && stations.to ? stations.to : normalized.to) + "," + ((stations && stations.toCode) || "")),
      "date=" + encodeURIComponent(normalized.date || formatDateInput(new Date())),
      "purpose_codes=" + encodeURIComponent(purposeCodeForTicketType(normalized.ticketType)),
      "flag=N,N,Y"
    ];
    return OFFICIAL_QUERY_PAGE + "?" + params.join("&");
  }

  return {
    OFFICIAL_QUERY_PAGE: OFFICIAL_QUERY_PAGE,
    STATION_SCRIPT_URL: STATION_SCRIPT_URL,
    SEAT_DEFS: SEAT_DEFS,
    DEFAULT_CONFIG: DEFAULT_CONFIG,
    BUILTIN_STATIONS: BUILTIN_STATIONS,
    REGION_DEFS: REGION_DEFS,
    formatDateInput: formatDateInput,
    addDays: addDays,
    normalizeDate: normalizeDate,
    normalizeStationInput: normalizeStationInput,
    normalizeRegionId: normalizeRegionId,
    normalizeTicketType: normalizeTicketType,
    purposeCodeForTicketType: purposeCodeForTicketType,
    normalizePassengerNames: normalizePassengerNames,
    filterStationsByRegion: filterStationsByRegion,
    regionContainsStation: regionContainsStation,
    normalizeConfig: normalizeConfig,
    configSignature: configSignature,
    parseStationScript: parseStationScript,
    parseTicketRow: parseTicketRow,
    seatAvailability: seatAvailability,
    parseTrainFilter: parseTrainFilter,
    matchesTrainType: matchesTrainType,
    analyzeTicketRows: analyzeTicketRows,
    timeToMinutes: timeToMinutes,
    formatDuration: formatDuration,
    formatClock: formatClock,
    officialQueryUrl: officialQueryUrl
  };
});
