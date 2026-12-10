// api/line-notify_05-5.js
import { createClient } from '@supabase/supabase-js';

// 測試階段：false（僅限 SGJ-Vicky）；全體開放：改為 true
const PLAN_ONE_ENABLED_FOR_ALL = true;
const PLAN_ONE_ALLOWED_SERIALS = new Set(['SGJ-Vicky']);

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { user_data } = req.body; // [{ serial_number, battery, light, daily_tag?, weighted_battery? }, ...]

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

    // 取得數值化的 Personal_Battery_weighted_round（恢復指數）
    const getWeightedBattery = (item, fallbackBattery) => {
      const rawWeighted =
        item?.weighted_battery !== undefined && item?.weighted_battery !== null && item?.weighted_battery !== ''
          ? item.weighted_battery
          : item?.Personal_Battery_weighted_round;

      if (rawWeighted !== undefined && rawWeighted !== null && rawWeighted !== '') {
        const parsed = Number(rawWeighted);
        if (Number.isFinite(parsed)) return parsed;
      }

      return Number.isFinite(fallbackBattery) ? fallbackBattery : null;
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
      const weightedBattery = getWeightedBattery(item, batteryVal);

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

    // 依 focusContent 與 Personal_Battery_weighted_round 組裝額外語氣指引
    const buildStableToneInstruction = (focusContent, weightedBattery) => {
      if (!focusContent.includes('目前整體狀態穩定')) {
        return '';
      }

      if (!Number.isFinite(weightedBattery)) {
        return '\n6. focusContent 包含「目前整體狀態穩定」，請用自然、親切的語氣表達，避免固定套用同一句誇讚。';
      }

      if (weightedBattery >= 90) {
        return `\n6. focusContent 包含「目前整體狀態穩定」，且恢復指數（Personal_Battery_weighted_round）為 ${weightedBattery}（>=90），請使用讚賞語氣（例如：很棒），不要說成「目前看起來你的整體狀態都很穩定，很棒耶！」這種千篇一律的句式。`;
      }

      if (weightedBattery >= 70) {
        return `\n6. focusContent 包含「目前整體狀態穩定」，且恢復指數（Personal_Battery_weighted_round）為 ${weightedBattery}（70~89），請使用肯定、鼓勵語氣（例如：不錯喔），不要說成「很棒耶！」。`;
      }

      if (weightedBattery >= 60) {
        return `\n6. focusContent 包含「目前整體狀態穩定」，且恢復指數（Personal_Battery_weighted_round）為 ${weightedBattery}（60~69），請使用鼓勵、支持語氣（例如：再加油、一起加油），不要說成「很棒耶！」。`;
      }

      return `\n6. focusContent 包含「目前整體狀態穩定」，目前恢復指數（Personal_Battery_weighted_round）為 ${weightedBattery}，請用溫和、支持的語氣陪伴提醒。`;
    };

    // --- 方案一：使用 gemini-3.8-flash 依據 focusContent 編輯 LINE 訊息 ---
    const generatePlanOneMsg = async (focusContent, nickname, weightedBattery) => {
      if (!geminiApiKey || !focusContent) return null;

      const weightedDisplay = Number.isFinite(weightedBattery) ? weightedBattery : '未提供';
      const stableToneInstruction = buildStableToneInstruction(focusContent, weightedBattery);

      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${geminiApiKey}`;
      const prompt = `請依據以下健康分析摘要（focusContent），幫我編輯成一段親切、像平輩朋友語氣（使用「你」，嚴禁使用敬稱）的 LINE 推播訊息：
- 稱呼對象：${nickname || '你'}
- focusContent：${focusContent}
- 恢復指數（Personal_Battery_weighted_round）：${weightedDisplay}

【撰寫要求】
1. 清楚告知今天的健康資訊已經分析完成。
2. 自然融入上述 focusContent 的核心重點，不要生硬照念欄位名稱，也不要輸出 Markdown 語法或 JSON。
3. 可適當加入合適的 emoji，讓語氣更生動自然；但因為多半在白天發送，請避免使用 💤、🌙、🛌 等與睡眠、夜間相關的 emoji。
4. 若提到恢復指數（Personal_Battery_weighted_round），請一律稱為「恢復指數」，不可說成「電量」；恢復指數是沒有單位的數值，不可加上「分」或「%」（例如：請說「恢復指數有85」，不要說「電量有85分」）。
5. 明確引導可登入「${portalUrl}」查看詳細內容。${stableToneInstruction}
6. 最後務必附上這段文字（一字不漏）：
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
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) return null;

      return text.includes(androidReminder) ? text : `${text}\n\n${androidReminder}`;
    };

    // 3. 逐一組裝並發送 LINE 推播
    const pushPromises = validUsers.map(async (user) => {
      const data = user_data.find(d => d.serial_number === user.serial_number) || {};
      let finalMessage = null;

      const canUsePlanOne =
        PLAN_ONE_ENABLED_FOR_ALL || PLAN_ONE_ALLOWED_SERIALS.has(user.serial_number);

      if (canUsePlanOne) {
        try {
          const focusContent = await calculateFocusContent(data);
          if (focusContent) {
            const fallbackBattery = Number(data?.battery);
            const weightedBattery = getWeightedBattery(data, fallbackBattery);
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
