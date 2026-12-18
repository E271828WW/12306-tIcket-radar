(function () {
  "use strict";

  const Common = globalThis.TicketRadarCommon;
  const $ = function (id) {
    return document.getElementById(id);
  };

  const elements = {
    statusPill: $("statusPill"),
    statusLabel: $("statusLabel"),
    siteBanner: $("siteBanner"),
    openSiteBtn: $("openSiteBtn"),
    fromInput: $("fromInput"),
    toInput: $("toInput"),
    fromRegion: $("fromRegion"),
    toRegion: $("toRegion"),
    swapBtn: $("swapBtn"),
    dateInput: $("dateInput"),
    presaleHint: $("presaleHint"),
    ticketTypeInputs: Array.from(document.querySelectorAll('input[name="ticketType"]')),
    ticketTypeHint: $("ticketTypeHint"),
    trainType: $("trainType"),
    trainFilter: $("trainFilter"),
    seatChips: $("seatChips"),
    seatSelectionHint: $("seatSelectionHint"),
    intervalSec: $("intervalSec"),
    minRemaining: $("minRemaining"),
    autoOpen: $("autoOpen"),
    sound: $("sound"),
    notify: $("notify"),
    stopAfterMatch: $("stopAfterMatch"),
    directPurchase: $("directPurchase"),
    directPurchasePanel: $("directPurchasePanel"),
    directPurchaseConfig: $("directPurchaseConfig"),
    passengerNames: $("passengerNames"),
    autoSubmitOrder: $("autoSubmitOrder"),
    studentTicketNotice: $("studentTicketNotice"),
    directPurchaseAgree: $("directPurchaseAgree"),
    startBtn: $("startBtn"),
    startBtnLabel: $("startBtnLabel"),
    stopBtn: $("stopBtn"),
    clearFormBtn: $("clearFormBtn"),
    dashboard: $("dashboard"),
    countdown: $("countdown"),
    runSummary: $("runSummary"),
    runSubtext: $("runSubtext"),
    matchCard: $("matchCard"),
    matchTrain: $("matchTrain"),
    matchSeat: $("matchSeat"),
    matchStart: $("matchStart"),
    matchArrive: $("matchArrive"),
    matchFrom: $("matchFrom"),
    matchTo: $("matchTo"),
    matchDuration: $("matchDuration"),
    candidateList: $("candidateList"),
    lastCheck: $("lastCheck"),
    scannedCount: $("scannedCount"),
    matchedCount: $("matchedCount"),
    logList: $("logList"),
    stationPicker: $("stationPicker"),
    stationPickerTitle: $("stationPickerTitle"),
    stationPickerHint: $("stationPickerHint"),
    stationPickerList: $("stationPickerList"),
    toast: $("toast")
  };

  let runtimeState = null;
  let activeTabIs12306 = false;
  let busy = false;
  let toastTimer = null;
  let saveTimer = null;
  let draftConfig = Common.normalizeConfig(Common.DEFAULT_CONFIG);
  let stationCatalog = Common.BUILTIN_STATIONS.slice();
  let activePickerSide = null;
  let pickerQuery = "";

  function chromeCall(fn) {
    return new Promise(function (resolve, reject) {
      fn(function (result) {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(result);
      });
    });
  }

  function sendBackground(message) {
    return new Promise(function (resolve, reject) {
      chrome.runtime.sendMessage(message, function (response) {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(response || { ok: false, error: "后台没有响应" });
      });
    });
  }

  function localGet(keys) {
    return chromeCall(function (callback) {
      chrome.storage.local.get(keys, callback);
    });
  }

  function localSet(value) {
    return chromeCall(function (callback) {
      chrome.storage.local.set(value, callback);
    });
  }

  function defaultConfig() {
    return Common.normalizeConfig(
      Object.assign({}, Common.DEFAULT_CONFIG, {
        date: Common.formatDateInput(Common.addDays(new Date(), 1))
      })
    );
  }

  function buildSeatChips() {
    const fragment = document.createDocumentFragment();
    Common.SEAT_DEFS.forEach(function (seat) {
      const label = document.createElement("label");
      label.className = "seat-chip";

      const input = document.createElement("input");
      input.type = "checkbox";
      input.name = "seat";
      input.value = seat.label;

      const text = document.createElement("span");
      text.textContent = seat.label;

      label.appendChild(input);
      label.appendChild(text);
      fragment.appendChild(label);
    });
    elements.seatChips.appendChild(fragment);
  }

  function buildRegionSelects() {
    [elements.fromRegion, elements.toRegion].forEach(function (select) {
      const fragment = document.createDocumentFragment();
      Common.REGION_DEFS.forEach(function (region) {
        const option = document.createElement("option");
        option.value = region.id;
        option.textContent = region.id === "all" ? region.label : region.label + "地区";
        fragment.appendChild(option);
      });
      select.replaceChildren(fragment);
      select.value = "all";
    });
  }

  function renderConfig(config) {
    closeStationPicker();
    draftConfig = Common.normalizeConfig(config);
    elements.fromInput.value = draftConfig.from;
    elements.toInput.value = draftConfig.to;
    elements.fromRegion.value = draftConfig.fromRegion;
    elements.toRegion.value = draftConfig.toRegion;
    elements.dateInput.value =
      draftConfig.date || Common.formatDateInput(Common.addDays(new Date(), 1));
    elements.ticketTypeInputs.forEach(function (input) {
      input.checked = input.value === draftConfig.ticketType;
    });
    elements.trainType.value = draftConfig.trainType;
    elements.trainFilter.value = draftConfig.trainFilter;
    elements.intervalSec.value = String(draftConfig.intervalSec);
    if (!elements.intervalSec.value) {
      elements.intervalSec.value = "20";
    }
    elements.minRemaining.value = String(draftConfig.minRemaining);
    elements.autoOpen.checked = draftConfig.autoOpen;
    elements.sound.checked = draftConfig.sound;
    elements.notify.checked = draftConfig.notify;
    elements.stopAfterMatch.checked = draftConfig.stopAfterMatch;
    elements.directPurchase.checked = draftConfig.directPurchase;
    elements.passengerNames.value = draftConfig.passengerNames;
    elements.autoSubmitOrder.checked = draftConfig.autoSubmitOrder;
    elements.directPurchaseAgree.checked = draftConfig.directPurchaseAgree;

    const selected = new Set(draftConfig.seats);
    elements.seatChips.querySelectorAll('input[type="checkbox"]').forEach(function (input) {
      input.checked = selected.has(input.value);
    });
    updateStationPlaceholders();
    draftConfig = readForm();
    updateDateHints();
    updateTicketTypeUI();
    updateDirectPurchaseUI();
    updateControls();
  }

  function readForm() {
    const seats = Array.from(
      elements.seatChips.querySelectorAll('input[type="checkbox"]:checked')
    ).map(function (input) {
      return input.value;
    });
    return Common.normalizeConfig({
      from: elements.fromInput.value,
      to: elements.toInput.value,
      fromRegion: elements.fromRegion.value,
      toRegion: elements.toRegion.value,
      ticketType:
        (elements.ticketTypeInputs.find(function (input) {
          return input.checked;
        }) || { value: "adult" }).value,
      date: elements.dateInput.value,
      trainType: elements.trainType.value,
      trainFilter: elements.trainFilter.value,
      seats: seats,
      intervalSec: elements.intervalSec.value,
      minRemaining: elements.minRemaining.value,
      autoOpen: elements.autoOpen.checked,
      sound: elements.sound.checked,
      notify: elements.notify.checked,
      stopAfterMatch: elements.stopAfterMatch.checked,
      directPurchase: elements.directPurchase.checked,
      autoSubmitOrder: elements.autoSubmitOrder.checked,
      passengerNames: elements.passengerNames.value,
      directPurchaseAgree: elements.directPurchaseAgree.checked
    });
  }

  function queueSave() {
    draftConfig = readForm();
    updateDateHints();
    updateTicketTypeUI();
    updateDirectPurchaseUI();
    updateControls();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      localSet({ config: draftConfig }).catch(function () {});
    }, 180);
  }

  async function saveNow() {
    clearTimeout(saveTimer);
    draftConfig = readForm();
    await localSet({ config: draftConfig });
    return draftConfig;
  }

  function setDateBounds() {
    const today = new Date();
    elements.dateInput.min = Common.formatDateInput(today);
    elements.dateInput.max = Common.formatDateInput(Common.addDays(today, 14));
  }

  function updateDateHints() {
    const dateText = elements.dateInput.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) {
      elements.presaleHint.textContent = "请选择日期";
      return;
    }
    const selected = new Date(dateText + "T00:00:00");
    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const diff = Math.round((selected.getTime() - start.getTime()) / 86400000);
    if (diff < 0) {
      elements.presaleHint.textContent = "日期已过";
    } else if (diff === 0) {
      elements.presaleHint.textContent = "今天出发";
    } else if (diff === 1) {
      elements.presaleHint.textContent = "明天出发";
    } else if (diff <= 14) {
      elements.presaleHint.textContent = diff + " 天后出发";
    } else {
      elements.presaleHint.textContent = "超出 15 天预售期";
    }
  }

  function showToast(message, isError) {
    clearTimeout(toastTimer);
    elements.toast.textContent = message;
    elements.toast.className = "toast show" + (isError ? " error" : "");
    toastTimer = setTimeout(function () {
      elements.toast.className = "toast";
    }, 3200);
  }

  function validateDraft() {
    const config = readForm();
    if (!config.from) {
      return "请填写出发站";
    }
    if (!config.to) {
      return "请填写到达站";
    }
    if (Common.normalizeStationInput(config.from) === Common.normalizeStationInput(config.to)) {
      return "出发站和到达站不能相同";
    }
    if (!config.date) {
      return "请选择乘车日期";
    }
    const today = Common.formatDateInput(new Date());
    if (config.date < today) {
      return "乘车日期不能早于今天";
    }
    if (config.directPurchase && !config.directPurchaseAgree) {
      return "请先阅读并勾选直达预订免责声明";
    }
    if (config.directPurchase && config.autoSubmitOrder && !config.passengerNames) {
      return "启用自动提交订单前必须填写乘车人姓名";
    }
    return "";
  }

  async function fetchStationSuggestions() {
    const cached = (await localGet("stationCache")).stationCache;
    if (cached && Array.isArray(cached.stations) && cached.stations.length) {
      renderStationOptions(cached.stations);
    } else {
      renderStationOptions(Common.BUILTIN_STATIONS);
    }

    const isFresh =
      cached &&
      cached.stations &&
      Date.now() - Number(cached.savedAt || 0) < 7 * 86400000;
    if (isFresh) {
      return;
    }

    try {
      const response = await fetch(Common.STATION_SCRIPT_URL, {
        method: "GET",
        credentials: "include",
        cache: "no-store"
      });
      if (!response.ok) {
        return;
      }
      const stations = Common.parseStationScript(await response.text());
      if (stations.length < 100) {
        return;
      }
      await localSet({
        stationCache: {
          version: 1,
          savedAt: Date.now(),
          stations: stations
        }
      });
      renderStationOptions(stations);
    } catch (_error) {
      // Built-in common stations remain available while offline.
    }
  }

  function renderStationOptions(stations) {
    stationCatalog = Array.isArray(stations) ? stations.slice() : Common.BUILTIN_STATIONS.slice();
    updateStationPlaceholders();
    if (activePickerSide) {
      renderStationPicker();
    }
  }

  function getRegionLabel(regionId) {
    const region = Common.REGION_DEFS.find(function (item) {
      return item.id === regionId;
    });
    return region ? region.label : "全部地区";
  }

  function getStationInputParts(side) {
    const isFrom = side === "from";
    return {
      isFrom: isFrom,
      input: isFrom ? elements.fromInput : elements.toInput,
      regionSelect: isFrom ? elements.fromRegion : elements.toRegion
    };
  }

  function updateStationPlaceholders() {
    ["from", "to"].forEach(function (side) {
      const parts = getStationInputParts(side);
      const regionId = Common.normalizeRegionId(parts.regionSelect.value);
      if (regionId === "all") {
        parts.input.placeholder = parts.isFrom ? "搜索全国车站" : "搜索全国车站";
      } else {
        parts.input.placeholder = "搜索" + getRegionLabel(regionId) + "或全国车站";
      }
    });
  }

  function stationMatchesQuery(station, query) {
    const needle = String(query || "").trim().toLowerCase();
    if (!needle) {
      return true;
    }
    return (
      String(station.name || "").toLowerCase().includes(needle) ||
      String(station.pinyin || "").toLowerCase().includes(needle) ||
      String(station.short || "").toLowerCase().includes(needle) ||
      String(station.code || "").toLowerCase().includes(needle)
    );
  }

  function getPickerGroups(regionId, query) {
    if (regionId === "all") {
      const stations = stationCatalog.filter(function (station) {
        return stationMatchesQuery(station, query);
      });
      return [
        {
          id: "all",
          label: "全部地区",
          stations: stations
        }
      ];
    }

    const regionStations = Common.filterStationsByRegion(stationCatalog, regionId);
    const preferredNames = new Set(regionStations.map(function (station) {
      return station.name;
    }));
    const preferred = regionStations.filter(function (station) {
      return stationMatchesQuery(station, query);
    });
    const others = stationCatalog.filter(function (station) {
      return !preferredNames.has(station.name) && stationMatchesQuery(station, query);
    });
    const groups = [];
    if (preferred.length) {
      groups.push({
        id: "region",
        label: getRegionLabel(regionId) + "地区",
        stations: preferred
      });
    }
    if (others.length) {
      groups.push({
        id: "others",
        label: "全国其他站点",
        stations: others
      });
    }
    return groups;
  }

  function createPickerItem(station, currentValue) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "picker-item";
    button.setAttribute("role", "option");
    button.dataset.stationName = station.name;
    const isCurrent =
      Common.normalizeStationInput(currentValue) === station.name ||
      String(currentValue || "").trim().toUpperCase() === station.code;
    button.setAttribute("aria-selected", isCurrent ? "true" : "false");
    if (isCurrent) {
      button.classList.add("is-current");
    }

    const main = document.createElement("span");
    main.className = "picker-item-main";
    const name = document.createElement("span");
    name.className = "picker-name";
    name.textContent = station.name;
    const pinyin = document.createElement("span");
    pinyin.className = "picker-pinyin";
    pinyin.textContent = station.pinyin || "";
    main.appendChild(name);
    main.appendChild(pinyin);

    const code = document.createElement("span");
    code.className = "picker-code";
    code.textContent = station.code || "";
    button.appendChild(main);
    button.appendChild(code);
    return button;
  }

  function renderStationPicker() {
    if (!activePickerSide) {
      return;
    }
    const parts = getStationInputParts(activePickerSide);
    const regionId = Common.normalizeRegionId(parts.regionSelect.value);
    const query = pickerQuery.trim();
    const groups = getPickerGroups(regionId, query);
    const matchCount = groups.reduce(function (total, group) {
      return total + group.stations.length;
    }, 0);

    elements.stationPickerTitle.textContent =
      activePickerSide === "from" ? "选择出发站" : "选择到达站";
    if (matchCount) {
      const scope =
        regionId === "all"
          ? ""
          : " · " + getRegionLabel(regionId) + "优先";
      elements.stationPickerHint.textContent =
        (query ? "匹配 " : "") + matchCount + " 站" + scope + " · 共 " + stationCatalog.length + " 站";
    } else {
      elements.stationPickerHint.textContent = "共 " + stationCatalog.length + " 个官方站点";
    }

    const fragment = document.createDocumentFragment();
    groups.forEach(function (group) {
      const header = document.createElement("div");
      header.className = "picker-group-title";
      const label = document.createElement("b");
      label.textContent = group.label;
      const count = document.createElement("span");
      count.textContent = group.stations.length + " 站";
      header.appendChild(label);
      header.appendChild(count);
      fragment.appendChild(header);

      group.stations.forEach(function (station) {
        fragment.appendChild(createPickerItem(station, parts.input.value));
      });
    });

    if (!matchCount) {
      const empty = document.createElement("div");
      empty.className = "picker-empty";
      empty.textContent = "没有找到该车站，可尝试输入站名、拼音或三字电报码";
      fragment.appendChild(empty);
    }
    elements.stationPickerList.replaceChildren(fragment);
    elements.stationPickerList.scrollTop = 0;
  }

  function openStationPicker(side, preserveQuery) {
    activePickerSide = side;
    if (!preserveQuery) {
      pickerQuery = "";
    }
    elements.stationPicker.hidden = false;
    elements.fromInput.setAttribute(
      "aria-expanded",
      side === "from" ? "true" : "false"
    );
    elements.toInput.setAttribute(
      "aria-expanded",
      side === "to" ? "true" : "false"
    );
    renderStationPicker();
  }

  function closeStationPicker() {
    if (!elements.stationPicker) {
      return;
    }
    activePickerSide = null;
    pickerQuery = "";
    elements.stationPicker.hidden = true;
    elements.fromInput.setAttribute("aria-expanded", "false");
    elements.toInput.setAttribute("aria-expanded", "false");
  }

  function handleRegionChange(side) {
    openStationPicker(side, false);
    queueSave();
  }

  function handleStationInput(side) {
    const parts = getStationInputParts(side);
    pickerQuery = parts.input.value.trim();
    openStationPicker(side, true);
  }

  function selectStationFromPicker(stationName) {
    if (!activePickerSide) {
      return;
    }
    const parts = getStationInputParts(activePickerSide);
    parts.input.value = stationName;
    updateStationPlaceholders();
    queueSave();
    closeStationPicker();
  }

  function statusInfo(runtime) {
    const direct = Boolean(runtime && runtime.directPurchase);
    if (!runtime || !runtime.active) {
      if (runtime && runtime.phase === "matched") {
        if (direct) {
          return { label: "直达提醒", className: "direct", dashboard: "is-direct is-matched" };
        }
        return { label: "已命中", className: "matched", dashboard: "is-matched" };
      }
      if (runtime && runtime.phase === "error") {
        return { label: "已停止", className: "error", dashboard: "is-error" };
      }
      return { label: "待命", className: "idle", dashboard: "" };
    }
    if (runtime.phase === "matched") {
      if (direct) {
        return { label: "红色提醒", className: "direct", dashboard: "is-direct is-matched is-active" };
      }
      return { label: "已命中", className: "matched", dashboard: "is-matched is-active" };
    }
    if (runtime.phase === "error") {
      if (direct) {
        return { label: "重试中", className: "direct", dashboard: "is-direct is-active" };
      }
      return { label: "重试中", className: "error", dashboard: "is-active is-error" };
    }
    if (direct) {
      return { label: "直达监控", className: "direct", dashboard: "is-direct is-active" };
    }
    return { label: "监控中", className: "monitoring", dashboard: "is-active" };
  }

  function getSelectedTicketType() {
    const selected = elements.ticketTypeInputs.find(function (input) {
      return input.checked;
    });
    return selected ? selected.value : "adult";
  }

  function updateTicketTypeUI() {
    const ticketType = getSelectedTicketType();
    elements.ticketTypeHint.textContent =
      ticketType === "student"
        ? "学生票：使用学生票参数查询并进入学生预订"
        : "普通票：按成人票查询与预订";
    elements.studentTicketNotice.hidden = !(
      elements.directPurchase.checked && ticketType === "student"
    );
  }

  function updateDirectPurchaseUI() {
    const enabled = Boolean(elements.directPurchase.checked);
    updateTicketTypeUI();
    elements.directPurchasePanel.classList.toggle("is-enabled", enabled);
    elements.directPurchaseConfig.hidden = !enabled;
    elements.passengerNames.disabled = !enabled;
    elements.autoSubmitOrder.disabled = !enabled;
    elements.directPurchaseAgree.disabled = !enabled;
    elements.startBtn.classList.toggle("danger", enabled);
  }

  function updateControls() {
    const runtime = runtimeState || {};
    const sameConfig =
      runtime.configSignature &&
      runtime.configSignature === Common.configSignature(draftConfig);

    if (busy) {
      elements.startBtnLabel.textContent = "处理中…";
    } else if (runtime.active && sameConfig) {
      elements.startBtnLabel.textContent = "立即复查";
    } else if (runtime.active) {
      elements.startBtnLabel.textContent = "应用新条件";
    } else {
      elements.startBtnLabel.textContent = "开始监控";
    }
    elements.startBtn.disabled = busy;
    elements.stopBtn.disabled = busy || !runtime.active;

    const selectedCount = elements.seatChips.querySelectorAll(
      'input[type="checkbox"]:checked'
    ).length;
    elements.seatSelectionHint.textContent = selectedCount
      ? "已选 " + selectedCount + " 种，按顺序优先"
      : "未选时匹配任意余票席别";
  }

  function formatRunSubtext(runtime) {
    if (!runtime || (!runtime.active && !runtime.phase)) {
      return "首次启动会加载 12306 官方车站表";
    }
    if (runtime.phase === "matched" && runtime.match) {
      const ticketName = runtime.ticketType === "student" ? "学生票" : "普通票";
      if (runtime.directPurchase) {
        if (runtime.active) {
          return "红色提醒已触发；出现新的匹配结果时会再次进入" + ticketName + "直达预订";
        }
        return "已触发" + ticketName + "红色直达预订提醒；请核对官方订单中的票种、乘车人和价格";
      }
      if (runtime.active) {
        return "仍在持续监控；出现新的匹配结果时会再次提醒";
      }
      return "已触发" + ticketName + "提醒，请到 12306 官方页面登录并完成下单";
    }
    if (runtime.phase === "error") {
      return runtime.lastError || "查询暂时失败，将自动重试";
    }
    if (runtime.active) {
      const stations = runtime.stations || {};
      const route =
        stations.from && stations.to ? stations.from + " → " + stations.to : "正在解析行程";
      const interval = draftConfig.intervalSec || 20;
      const ticketPrefix = runtime.ticketType === "student" ? "学生票 · " : "";
      return (
        ticketPrefix +
        route +
        " · 每 " +
        interval +
        " 秒复查一次" +
        (runtime.directPurchase ? " · 直达预订已开启" : "")
      );
    }
    return "填写行程后开始监控余票";
  }

  function renderCandidates(runtime) {
    const candidates = runtime && Array.isArray(runtime.candidates) ? runtime.candidates : [];
    if (!candidates.length) {
      elements.candidateList.hidden = true;
      elements.candidateList.replaceChildren();
      return;
    }
    const fragment = document.createDocumentFragment();
    candidates.forEach(function (candidate) {
      const pill = document.createElement("div");
      pill.className = "candidate-pill";
      const code = document.createElement("b");
      code.textContent = candidate.code;
      const seat = document.createElement("span");
      seat.textContent = candidate.seat + " " + (candidate.seatDisplay || "");
      pill.appendChild(code);
      pill.appendChild(seat);
      fragment.appendChild(pill);
    });
    elements.candidateList.replaceChildren(fragment);
    elements.candidateList.hidden = false;
  }

  function renderLogs(runtime) {
    const logs = runtime && Array.isArray(runtime.logs) ? runtime.logs : [];
    if (!logs.length) {
      const empty = document.createElement("li");
      empty.className = "empty-log";
      empty.textContent = "暂无运行记录";
      elements.logList.replaceChildren(empty);
      return;
    }
    const fragment = document.createDocumentFragment();
    logs.slice(0, 10).forEach(function (entry) {
      const item = document.createElement("li");
      item.className = entry.level === "success" || entry.level === "error" ? entry.level : "";
      const time = document.createElement("time");
      time.textContent = Common.formatClock(entry.at);
      const message = document.createElement("span");
      message.textContent = entry.message || "";
      item.appendChild(time);
      item.appendChild(message);
      fragment.appendChild(item);
    });
    elements.logList.replaceChildren(fragment);
  }

  function renderRuntime(runtime) {
    runtimeState = runtime || { active: false, phase: "idle", logs: [] };
    const state = runtimeState;
    const status = statusInfo(state);
    elements.statusPill.className = "status-pill " + status.className;
    elements.statusLabel.textContent = status.label;
    elements.dashboard.className = "dashboard" + (status.dashboard ? " " + status.dashboard : "");
    elements.runSummary.textContent =
      state.summary || (state.active ? "正在准备余票查询…" : "填写行程后开始监控");
    elements.runSubtext.textContent = formatRunSubtext(state);
    elements.lastCheck.textContent = Common.formatClock(state.lastCheck);
    elements.scannedCount.textContent = (Number(state.scanned) || 0) + " 趟";
    elements.matchedCount.textContent = (Number(state.matchedTrainCount) || 0) + " 趟";

    const match = state.match;
    if (match) {
      elements.matchCard.hidden = false;
      elements.matchTrain.textContent = match.code || "--";
      elements.matchSeat.textContent =
        (match.seat || "余票") + " " + (match.seatDisplay || "有票");
      elements.matchStart.textContent = match.startTime || "--:--";
      elements.matchArrive.textContent = match.arriveTime || "--:--";
      elements.matchFrom.textContent =
        match.fromName || (state.stations && state.stations.from) || draftConfig.from;
      elements.matchTo.textContent =
        match.toName || (state.stations && state.stations.to) || draftConfig.to;
      elements.matchDuration.textContent = Common.formatDuration(match.duration);
    } else {
      elements.matchCard.hidden = true;
    }

    renderCandidates(state);
    renderLogs(state);
    updateCountdown();
    updateControls();
  }

  function updateCountdown() {
    const runtime = runtimeState;
    if (!runtime || !runtime.active) {
      elements.countdown.textContent =
        runtime && runtime.phase === "matched" ? "已命中" : "未运行";
      return;
    }
    if (!runtime.nextCheck) {
      elements.countdown.textContent = "正在查询…";
      return;
    }
    const seconds = Math.max(0, Math.ceil((runtime.nextCheck - Date.now()) / 1000));
    elements.countdown.textContent = seconds > 0 ? seconds + " 秒后复查" : "即将复查…";
  }

  function setBusy(value) {
    busy = value;
    updateControls();
  }

  async function getActiveTab() {
    try {
      const tabs = await chromeCall(function (callback) {
        chrome.tabs.query({ active: true, currentWindow: true }, callback);
      });
      return tabs && tabs[0] ? tabs[0] : null;
    } catch (_error) {
      return null;
    }
  }

  function is12306Tab(tab) {
    return Boolean(tab && /^https:\/\/kyfw\.12306\.cn\//.test(String(tab.url || "")));
  }

  async function startMonitoring() {
    const validationError = validateDraft();
    if (validationError) {
      showToast(validationError, true);
      return;
    }

    setBusy(true);
    try {
      const config = await saveNow();
      let response = null;
      const activeTab = await getActiveTab();

      if (is12306Tab(activeTab)) {
        try {
          response = await chromeCall(function (callback) {
            chrome.tabs.sendMessage(
              activeTab.id,
              { type: "START_MONITOR", force: true },
              callback
            );
          });
        } catch (_error) {
          response = null;
        }
      }

      if (!response || !response.ok) {
        response = await sendBackground({
          type: "START_MONITOR",
          config: config
        });
      }

      if (!response || !response.ok) {
        throw new Error((response && response.error) || "启动监控失败");
      }

      if (response.opened) {
        showToast("正在打开 12306 官方查票页并开始监控…");
      } else {
        showToast("监控已启动，发现余票后会立即提醒");
      }
      setTimeout(refreshRuntime, 350);
    } catch (error) {
      showToast(error && error.message ? error.message : "启动监控失败", true);
    } finally {
      setBusy(false);
    }
  }

  async function stopMonitoring() {
    setBusy(true);
    try {
      const response = await sendBackground({ type: "STOP_MONITOR" });
      if (!response || !response.ok) {
        throw new Error((response && response.error) || "停止监控失败");
      }
      showToast("监控已停止");
      await refreshRuntime();
    } catch (error) {
      showToast(error && error.message ? error.message : "停止监控失败", true);
    } finally {
      setBusy(false);
    }
  }

  async function refreshRuntime() {
    const state = await localGet("runtime");
    renderRuntime(state.runtime);
  }

  async function openOfficialPage() {
    try {
      await sendBackground({ type: "OPEN_12306" });
      await detectActiveTab();
      showToast("已打开 12306 官方查票页");
      setTimeout(function () {
        window.close();
      }, 250);
    } catch (error) {
      showToast(error && error.message ? error.message : "打开页面失败", true);
    }
  }

  async function detectActiveTab() {
    const tab = await getActiveTab();
    activeTabIs12306 = is12306Tab(tab);
    elements.siteBanner.hidden = activeTabIs12306;
  }

  function bindEvents() {
    elements.startBtn.addEventListener("click", startMonitoring);
    elements.stopBtn.addEventListener("click", stopMonitoring);
    elements.openSiteBtn.addEventListener("click", openOfficialPage);

    elements.swapBtn.addEventListener("click", function () {
      const from = elements.fromInput.value;
      const fromRegion = elements.fromRegion.value;
      elements.fromInput.value = elements.toInput.value;
      elements.toInput.value = from;
      elements.fromRegion.value = elements.toRegion.value;
      elements.toRegion.value = fromRegion;
      updateStationPlaceholders();
      if (activePickerSide) {
        renderStationPicker();
      }
      queueSave();
    });

    elements.fromRegion.addEventListener("change", function () {
      handleRegionChange("from");
    });
    elements.toRegion.addEventListener("change", function () {
      handleRegionChange("to");
    });
    elements.fromInput.addEventListener("focus", function () {
      openStationPicker("from", false);
    });
    elements.fromInput.addEventListener("input", function () {
      handleStationInput("from");
    });
    elements.toInput.addEventListener("focus", function () {
      openStationPicker("to", false);
    });
    elements.toInput.addEventListener("input", function () {
      handleStationInput("to");
    });

    elements.stationPicker.addEventListener("mousedown", function (event) {
      event.preventDefault();
    });
    elements.stationPickerList.addEventListener("click", function (event) {
      const target = event.target && event.target.closest
        ? event.target.closest("button[data-station-name]")
        : null;
      if (target) {
        selectStationFromPicker(target.dataset.stationName);
      }
    });
    document.addEventListener("mousedown", function (event) {
      if (!activePickerSide) {
        return;
      }
      const target = event.target;
      const insideRoute = target && target.closest ? target.closest(".route-row") : null;
      if (!insideRoute && !elements.stationPicker.contains(target)) {
        closeStationPicker();
      }
    });
    document.addEventListener("keydown", function (event) {
      if (!activePickerSide) {
        return;
      }
      if (event.key === "Escape") {
        closeStationPicker();
        return;
      }
      if (event.key === "ArrowDown") {
        const first = elements.stationPickerList.querySelector("button[data-station-name]");
        if (first) {
          event.preventDefault();
          first.focus();
        }
      }
    });

    document.querySelectorAll("[data-day-offset]").forEach(function (button) {
      button.addEventListener("click", function () {
        const offset = Number(button.getAttribute("data-day-offset")) || 0;
        elements.dateInput.value = Common.formatDateInput(Common.addDays(new Date(), offset));
        queueSave();
      });
    });

    [
      elements.fromInput,
      elements.toInput,
      elements.dateInput,
      elements.trainType,
      elements.trainFilter,
      elements.intervalSec,
      elements.minRemaining,
      elements.autoOpen,
      elements.sound,
      elements.notify,
      elements.stopAfterMatch,
      elements.directPurchase,
      elements.passengerNames,
      elements.autoSubmitOrder,
      elements.directPurchaseAgree
    ].forEach(function (input) {
      input.addEventListener("input", queueSave);
      input.addEventListener("change", queueSave);
    });

    elements.seatChips.addEventListener("change", queueSave);
    elements.ticketTypeInputs.forEach(function (input) {
      input.addEventListener("change", queueSave);
    });

    elements.clearFormBtn.addEventListener("click", function () {
      renderConfig(defaultConfig());
      localSet({ config: draftConfig }).catch(function () {});
      showToast("已恢复默认条件；点击“应用新条件”后生效");
    });

    chrome.storage.onChanged.addListener(function (changes, areaName) {
      if (areaName !== "local") {
        return;
      }
      if (changes.runtime) {
        renderRuntime(changes.runtime.newValue);
      }
      if (changes.stationCache && changes.stationCache.newValue) {
        const stations = changes.stationCache.newValue.stations;
        if (Array.isArray(stations) && stations.length) {
          renderStationOptions(stations);
        }
      }
    });
  }

  async function initialize() {
    buildSeatChips();
    buildRegionSelects();
    setDateBounds();
    bindEvents();

    const state = await localGet(["config", "runtime"]);
    const config = state.config ? Common.normalizeConfig(state.config) : defaultConfig();
    renderConfig(config);
    renderRuntime(state.runtime);
    await Promise.all([detectActiveTab(), fetchStationSuggestions()]);

    setInterval(updateCountdown, 250);
  }

  initialize().catch(function (error) {
    showToast("扩展初始化失败：" + (error && error.message ? error.message : "未知错误"), true);
  });
})();
