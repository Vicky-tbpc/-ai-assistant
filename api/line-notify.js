// api/line-notify_05-3.js
import { createClient } from '@supabase/supabase-js';

// 測試階段：false（僅限 SGJ-Vicky）；全體開放：改為 true
const PLAN_ONE_ENABLED_FOR_ALL = true;
const PLAN_ONE_ALLOWED_SERIALS = new Set(['SGJ-Vicky']);

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { user_data } = req.body; // [{ serial_number, battery, weighted_battery?, Personal_Battery_weighted_round?, light, daily_tag? }, ...]

    if (!Array.isArray(user_data) || user_data.length === 0) {
      return res.status(200).json({ message: '沒有需要通知的使用者' });
    }

    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const lineToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
    const geminiApiKey = process.env.GEMINI_API_KEY;

    const supabase = createClient(supabaseUrl, supabaseKey);
    const serialNumbers = user_data.map(u => u.serial_number).filter(Boolean);

    // 1. 撈取對應的 line_user_id
    const { data: users, error } = await supabase
      .from('user_credentials')
      .select('serial_number, line_user_id, nickname')
      .in('serial_number', serialNumbers);

    if (error) throw error;

    const validUsers = (users || []).filter(u => u.line_user_id);
    if (validUsers.length === 0) {
      return res.status(200).json({ message: '這些使用者未綁定 LINE ID' });
    }

    const androidReminder =
      "📱 Android 用戶小提醒~為了有更好的瀏覽體驗，請使用 Chrome 等瀏覽器開啟連結喔！";
    const portalUrl = "https://ai-assistant-eight-puce.vercel.app/";

    // --- 方案二：原有文字訊息邏輯 ---
    const generatePlanTwoMsg = (battery, light) => {
      const baseMessages = [
        "📊 今天的健康資訊更新囉！",
        "📊 嗨～你的健康分析完成囉~",
        "📊 今日健康分析更新囉～"
      ];
      let msg = baseMessages[Math.floor(Math.random() * baseMessages.length)] + "\n\n";

      if (battery === null && light === null) {
        msg += `💡 抽空看看自己的身體狀況吧👇\n${portalUrl}`;
        return `${msg}\n\n${androidReminder}`;
      }

      const warnings = [];
      if (battery !== null && battery !== undefined && Number.isFinite(Number(battery)) && Number(battery) < 60) {
        warnings.push(`🤒 今天的恢復指數為 ${battery}，屬於恢復不足，建議放慢節奏，多休息喔！`);
      }

      if (light === "黃燈") {
        warnings.push("⚠️ 今天的發炎風險為黃燈，屬於中等風險，可能有輕微發炎或壓力累積，要多注意飲食與作息喔！");
      } else if (light === "紅燈") {
        warnings.push("🚨 今天的發炎風險為紅燈，屬於高風險，身體發炎或壓力過高了，建議這兩天要徹底休息，必要時找醫生聊聊喔！");
      }

      if (warnings.length > 0) {
        msg += warnings.join('\n') + "\n\n✨ 抽空進入頁面回饋當天生理狀態吧👇";
      } else {
        msg += "💡 抽空看看自己的身體狀況吧👇";
      }

      msg += `\n${portalUrl}`;
      return `${msg}\n\n${androidReminder}`;
    };

    // 取得 Personal_Battery_weighted_round 數值（相容 notify_monitor 欄位）
    const getWeightedBatteryValue = (item) => {
      const candidates = [
        item?.Personal_Battery_weighted_round,
        item?.weighted_battery,
        item?.battery
      ];
      for (const val of candidates) {
        if (val !== null && val !== undefined && val !== '' && val !== '無資料') {
          const num = Number(val);
          if (Number.isFinite(num)) return num;
        }
      }
      return null;
    };

    // 依 Personal_Battery_weighted_round 產生「目前整體狀態穩定」的語氣指引
    const getStabilityToneInstruction = (focusContent, weightedBattery) => {
      if (!focusContent || !focusContent.includes('目前整體狀態穩定')) {
        return '無額外語氣調整。';
      }

      if (weightedBattery === null || !Number.isFinite(weightedBattery)) {
        return 'focusContent 包含「目前整體狀態穩定」，但缺少 Personal_Battery_weighted_round 數值，請以溫和、平穩的肯定語氣表達，避免過度誇張。';
      }

      if (weightedBattery >= 60 && weightedBattery < 70) {
        return `focusContent 包含「目前整體狀態穩定」，且 Personal_Battery_weighted_round 為 ${weightedBattery}（60~69 區間）：請使用「鼓勵、支持」的語氣（例如：再加油、一起加油），切勿直接說「很棒耶！」。`;
      }

      if (weightedBattery >= 70 && weightedBattery < 90) {
        return `focusContent 包含「目前整體狀態穩定」，且 Personal_Battery_weighted_round 為 ${weightedBattery}（70~89 區間）：請使用「肯定、鼓勵」的語氣（例如：不錯喔），切勿直接說「很棒耶！」。`;
      }

      if (weightedBattery >= 90) {
        return `focusContent 包含「目前整體狀態穩定」，且 Personal_Battery_weighted_round 為 ${weightedBattery}（>=90 區間）：可使用「讚賞」的語氣（例如：很棒）。`;
      }

      return 'focusContent 包含「目前整體狀態穩定」，請以溫和、支持的語氣表達，避免過度誇張。';
    };

    // --- 方案一：只計算 focusContent ---
    const calculateFocusContent = async (item) => {
      const rawBattery = item?.battery;
      if (rawBattery === null || rawBattery === undefined || rawBattery === '' || rawBattery === '無資料') {
        return null;
      }

      const batteryVal = Number(rawBattery);
      if (!Number.isFinite(batteryVal)) {
        return null;
      }

      const Daily_Tag = item?.daily_tag ? String(item.daily_tag).trim() : null;
      const lightStatus = item?.light !== undefined ? item.light : null;
      const weightedBattery = getWeightedBatteryValue(item) ?? batteryVal;

      const rawTagKey =
        Daily_Tag && !['NULL', 'undefined', 'null', '無資料'].includes(Daily_Tag)
          ? Daily_Tag
          : 'NULL/undefined';

      let rawLightKey = 'NULL/undefined';
      if (lightStatus === 'NA') {
        rawLightKey = 'NA';
      } else if (['綠燈', '黃燈', '紅燈'].includes(lightStatus)) {
        rawLightKey = lightStatus;
      }

      const batteryKey = batteryVal < 60 ? '<60' : '>=60';
      const lookupResultKey = `${batteryKey}, ${rawTagKey}, ${rawLightKey}`;
      console.log("Supabase Lookup Key:", lookupResultKey);

      const { data: focusData } = await supabase
        .from('priority_focus_lookup')
        .select('content')
        .eq('result', lookupResultKey)
        .maybeSingle();

      if (!focusData || !focusData.content) {
        return null;
      }

      let focusContent = focusData.content;

      const targetLookupKeys = new Set([
        '>=60, NULL/undefined, 綠燈',
        '>=60, 標準修復, 綠燈',
        '>=60, 黃金修復, 綠燈'
      ]);

      if (
        targetLookupKeys.has(lookupResultKey) &&
        Number.isFinite(weightedBattery) &&
        weightedBattery >= 60 &&
        weightedBattery < 90
      ) {
        focusContent = `${focusContent}可參考「恢復指數調整建議」進一步提升睡眠修復力。`;
      }

      return focusContent;
    };

    // --- 方案一：使用 gemini-3.8-flash 依據 focusContent 編輯 LINE 訊息 ---
    const generatePlanOneMsg = async (focusContent, nickname, weightedBattery) => {
      if (!geminiApiKey || !focusContent) return null;

      const stabilityToneRule = getStabilityToneInstruction(focusContent, weightedBattery);
      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${geminiApiKey}`;
      const prompt = `請依據以下健康分析摘要（focusContent），幫我編輯成一段親切、像平輩朋友語氣（使用「你」，嚴禁使用敬稱）的 LINE 推播訊息：
- 稱呼對象：${nickname || '你'}
- focusContent：${focusContent}
- 恢復指數（Personal_Battery_weighted_round）：${weightedBattery ?? '無資料'}

【撰寫要求】
1. 清楚告知今天的健康資訊已經分析完成。
2. 自然融入上述 focusContent 的核心重點，不要生硬照念欄位名稱，也不要輸出 Markdown 語法或 JSON。
3. 名詞與單位規範：提到恢復指數時，請使用「恢復指數」，**嚴禁說成「電量」**，且**絕對不要加上「分」或「%」**（例如：恢復指數有 75）。
4. 標點符號規範：陈述、肯定、鼓勵或感嘆語句**嚴禁使用「?」或「？」**，只有在真正的疑問句時才可使用問號。
5. 可適當加入合適的 emoji，讓語氣更生動自然；但因為多半在白天發送，**嚴禁使用 💤、🌙、🛌、🌃、🌌 等與睡眠、夜間相關的 emoji**，也不要輸出無法顯示的符號或「?」代替 emoji。
6. 語氣比對規則：${stabilityToneRule}
7. 明確引導可登入「${portalUrl}」查看詳細內容。
8. 最後務必附上這段文字（一字不漏）：
${androidReminder}`;

      const res = await fetch(geminiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.4 }
        })
      });

      if (!res.ok) {
        throw new Error(`Gemini API 錯誤: ${res.status}`);
      }

      const data = await res.json();
      let text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) return null;

      // 1. 移除可能誤用的睡眠/夜間 emoji
      text = text.replace(/[💤🌙🛌🌃🌌]/g, '');

      // 2. 移除既有 Android 提醒文字，避免重複或殘留「?」前綴，最後統一接上標準 androidReminder
      const reminderPattern = new RegExp(
        `(?:\\?\\s*|📱\\s*)?Android 用戶小提醒~為了有更好的瀏覽體驗，請使用 Chrome 等瀏覽器開啟連結喔！`,
        'g'
      );
      text = text.replace(reminderPattern, '').trim();

      // 3. 清理非問句語尾誤加的 ? 或 ？
      text = text
        .replace(/([^\n?？。！!～~]+?)\s*[?？]+(?=\s|$|\n)/g, (match, prefix) => {
          const looksLikeQuestion = /(嗎|呢|怎麼|為何|為什麼|哪裡|幾點|多少|要不要|可以嗎|好嗎)\s*$/.test(prefix);
          return looksLikeQuestion ? `${prefix.trim()}？` : prefix.trim();
        })
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      return `${text}\n\n${androidReminder}`;
    };

    // 3. 逐一組裝並發送 LINE 推播
    const pushPromises = validUsers.map(async (user) => {
      const data = user_data.find(d => d.serial_number === user.serial_number) || {};
      const weightedBattery = getWeightedBatteryValue(data);
      let finalMessage = null;

      const canUsePlanOne =
        PLAN_ONE_ENABLED_FOR_ALL || PLAN_ONE_ALLOWED_SERIALS.has(user.serial_number);

      if (canUsePlanOne) {
        try {
          const focusContent = await calculateFocusContent(data);
          if (focusContent) {
            finalMessage = await generatePlanOneMsg(focusContent, user.nickname, weightedBattery);
          }
        } catch (err) {
          console.warn(`[方案一失敗，改走方案二] serial=${user.serial_number}:`, err.message);
        }
      }

      if (!finalMessage) {
        finalMessage = generatePlanTwoMsg(data.battery ?? null, data.light ?? null);
      }

      return fetch('https://api.line.me/v2/bot/message/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${lineToken}`
        },
        body: JSON.stringify({
          to: user.line_user_id,
          messages: [{ type: 'text', text: finalMessage }]
        })
      });
    });

    await Promise.all(pushPromises);
    return res.status(200).json({ message: '通知發送成功', count: pushPromises.length });

  } catch (error) {
    console.error('通知失敗:', error);
    return res.status(500).json({ error: '通知失敗' });
  }
}
