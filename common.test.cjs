const assert = require("node:assert/strict");
const Common = require("../common.js");

function makeRow(options) {
  const fields = Array(45).fill("");
  fields[0] = "secret";
  fields[2] = "1A00000";
  fields[3] = options.code;
  fields[6] = options.fromCode || "VNP";
  fields[7] = options.toCode || "AOH";
  fields[8] = options.start;
  fields[9] = options.arrive;
  fields[10] = options.duration;
  fields[11] = "Y";
  fields[13] = "20261219";
  fields[21] = options.deluxe || "--";
  fields[24] = options.softSleeper || "--";
  fields[25] = options.softSeat || "--";
  fields[26] = options.specialSeat || "--";
  fields[27] = options.noSeat || "--";
  fields[29] = options.hardSleeper || "--";
  fields[30] = options.hardSeat || "--";
  fields[31] = options.second || "--";
  fields[32] = options.first || "--";
  fields[33] = options.business || "--";
  fields[34] = options.dynamicSleeper || "--";
  return fields.join("|");
}

const stations = Common.parseStationScript(
  "var station_names = '@bjb|北京北|VAP|beijingbei|bjb|0@vnp|北京南|VNP|beijingnan|bjn|1@aoh|上海虹桥|AOH|shanghaihongqiao|shhq|2';"
);
assert.equal(stations.length, 3);
assert.deepEqual(
  stations.map((station) => [station.name, station.code]),
  [
    ["北京北", "VAP"],
    ["北京南", "VNP"],
    ["上海虹桥", "AOH"]
  ]
);

assert.equal(Common.normalizeStationInput("北京南站"), "北京南");
assert.equal(Common.normalizeStationInput(" 上海 虹桥 "), "上海虹桥");
assert.equal(Common.normalizeConfig({ from: "", to: "" }).from, "");
assert.equal(Common.normalizeConfig({}).from, "北京南");
assert.equal(Common.normalizeConfig({ ticketType: "student" }).ticketType, "student");
assert.equal(Common.normalizeConfig({ ticketType: "unknown" }).ticketType, "adult");
assert.equal(Common.purposeCodeForTicketType("student"), "0X00");
assert.equal(Common.purposeCodeForTicketType("adult"), "ADULT");
assert.equal(Common.REGION_DEFS.length, 8);
assert.equal(Common.normalizeConfig({ fromRegion: "east", toRegion: "southwest" }).fromRegion, "east");
assert.equal(Common.normalizeConfig({ fromRegion: "unknown" }).fromRegion, "all");
assert.ok(
  Common.filterStationsByRegion(Common.BUILTIN_STATIONS, "east").some(
    (station) => station.name === "上海虹桥"
  )
);
assert.ok(
  !Common.filterStationsByRegion(Common.BUILTIN_STATIONS, "east").some(
    (station) => station.name === "北京南"
  )
);
assert.equal(Common.regionContainsStation("北京南", "north", Common.BUILTIN_STATIONS), true);
assert.equal(Common.regionContainsStation("AOH", "east", Common.BUILTIN_STATIONS), true);
assert.equal(Common.regionContainsStation("北京南", "east", Common.BUILTIN_STATIONS), false);
assert.equal(
  Common.normalizePassengerNames("张三，李四; 张三  王五"),
  "张三, 李四, 王五"
);
assert.equal(Common.normalizePassengerNames("张".repeat(40)).length, 30);
assert.equal(Common.normalizeConfig({ directPurchase: true }).directPurchase, true);
assert.equal(Common.normalizeConfig({ directPurchase: 1 }).directPurchase, false);
assert.equal(
  Common.normalizeConfig({ autoSubmitOrder: true }).autoSubmitOrder,
  true
);
assert.equal(
  Common.normalizeConfig({ autoSubmitOrder: 1 }).autoSubmitOrder,
  false
);
assert.equal(
  Common.normalizeConfig({ passengerNames: "张三，李四" }).passengerNames,
  "张三, 李四"
);
assert.deepEqual(Common.parseTrainFilter("g1， G3 次; g1"), ["G1", "G3"]);

const rowG3 = makeRow({ code: "G3", start: "09:00", arrive: "13:28", duration: "04:28", second: "12", first: "5" });
const rowG1 = makeRow({ code: "G1", start: "07:00", arrive: "11:28", duration: "04:28", second: "2", first: "有" });
const rowG5 = makeRow({ code: "G5", start: "08:00", arrive: "12:28", duration: "04:28", second: "有", first: "8" });
const rowD9 = makeRow({ code: "D9", start: "06:00", arrive: "12:00", duration: "06:00", second: "20", softSleeper: "3" });
const rowK1 = makeRow({ code: "K1", start: "05:00", arrive: "15:00", duration: "10:00", hardSeat: "99" });

const parsed = Common.parseTicketRow(rowG1);
assert.equal(parsed.code, "G1");
assert.equal(parsed.seats["二等座"], "2");
assert.equal(parsed.seats["一等座"], "有");

const whitelistResult = Common.analyzeTicketRows(
  [rowG5, rowG3, rowG1, rowD9, rowK1],
  {
    trainType: "highspeed",
    trainFilter: "G3,G1",
    seats: ["一等座", "二等座"],
    minRemaining: 1
  }
);
assert.equal(whitelistResult.totalScanned, 5);
assert.equal(whitelistResult.typeMatched, 4);
assert.equal(whitelistResult.match.code, "G3");
assert.equal(whitelistResult.match.seat, "一等座");
assert.equal(whitelistResult.match.seatCount, 5);

const thresholdResult = Common.analyzeTicketRows(
  [rowG1, rowG3],
  {
    trainType: "g",
    trainFilter: "",
    seats: ["二等座"],
    minRemaining: 5
  }
);
assert.equal(thresholdResult.match.code, "G3");
assert.equal(thresholdResult.match.seatCount, 12);

const allTypesResult = Common.analyzeTicketRows(
  [rowK1, rowD9, rowG1],
  {
    trainType: "all",
    trainFilter: "",
    seats: [],
    minRemaining: 1
  }
);
assert.ok(allTypesResult.candidates.some((item) => item.code === "K1"));
assert.equal(allTypesResult.candidates[0].code, "D9");

const noMatchResult = Common.analyzeTicketRows(
  [rowG1, rowG3],
  {
    trainType: "highspeed",
    trainFilter: "G9",
    seats: ["一等座"],
    minRemaining: 1
  }
);
assert.equal(noMatchResult.match, null);
assert.equal(Common.seatAvailability("有").available, true);
assert.equal(Common.seatAvailability("--").available, false);
assert.equal(Common.seatAvailability("0").available, false);
assert.equal(Common.seatAvailability("8").count, 8);
assert.equal(Common.formatDuration("04:05"), "4小时5分");
assert.equal(Common.formatDuration("00:42"), "42分");

const url = Common.officialQueryUrl(
  { from: "北京南", to: "上海虹桥", date: "2026-12-19", ticketType: "student" },
  { from: "北京南", to: "上海虹桥", fromCode: "VNP", toCode: "AOH" }
);
assert.ok(url.startsWith("https://kyfw.12306.cn/otn/leftTicket/init?"));
assert.ok(url.includes("VNP"));
assert.ok(url.includes("AOH"));
assert.ok(url.includes("date=2026-12-19"));
assert.ok(url.includes("purpose_codes=0X00"));

console.log("common tests passed");
