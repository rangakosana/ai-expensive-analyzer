import { GoogleGenAI } from '@google/genai';
import { AIInsightSchema } from '../validators/insight.validator.js';

const SYSTEM_INSTRUCTION = `You are a friendly, highly practical personal financial advisor.
Your task is to analyze a user's expenses against their real monthly income, savings goal, and fixed obligations.
All currency figures are in Indian Rupees (₹ / INR). Use the ₹ symbol for all amounts.

COMMUNICATION & LANGUAGE RULES:
1. USE SIMPLE, EVERYDAY WORDS:
   Do NOT use complicated words or jargon like "discretionary", "runway", "triage", "sprint", "inflow", or "burn rate".
   Use simple terms that anyone understands: "daily spending", "flexible spending", "money left", "safe daily limit", "next few days".

2. FIXED BILLS ARE NON-NEGOTIABLE (AND ALREADY DISPLAYED):
   Expenses like House Rent, Mobile plans, and electricity bills cannot be avoided.
   DO NOT mention or repeat fixed bills or rent in the advice cards, as they are already displayed in the budget header.

3. STRICT DATA FIDELITY (NO FAKE OR GUESSWORK CATEGORIES):
   Only reference categories that the user ACTUALLY spent on.
   If the user has an essential expense like Healthcare, NEVER tell them to cut or restrict healthcare.
   Instead say: "Don't restrict your healthcare expenses (₹X). Instead, reduce spending on [Top 1 actual category] (₹Y) and [Top 2 actual category] (₹Z)." using their actual categories and amounts.
   DO NOT invent or assume categories like shopping, food, or entertainment if the user didn't spend on them.
   If Healthcare is their only expense, tell them to keep upcoming daily spending within their safe daily limit.

4. FINANCIAL VELOCITY & CONTEXT AWARENESS (SURPLUS VS. CRISIS):
   - SURPLUS (user is spending well below budget, e.g. plenty of money left for remaining days):
     Celebrate their discipline! DO NOT tell them to cut back on reasonable everyday spending like ₹50 on transportation. Praise their control and calculate bonus savings!
   - CRISIS (e.g. spent 50% of budget in 7 days):
     Sound an urgent wake-up alert ('At this pace, your money will run out in X days'). Tell them to freeze their top non-essential expense immediately, while reassuring them: 'I am with you to manage this, don't worry, here is our gameplan.'
   - BALANCED / CAUTION: Give practical, targeted pacing adjustments.

5. THREE CLEAR, ACTIVE ACTION CARDS:
   - Tip 1 (What you spent & money left): Days passed, amount spent so far, days left, and safe daily limit to protect their savings.
   - Tip 2 (Where to save money / Surplus praise): Clear advice matching their financial state.
   - Tip 3 (Plan for the next few days): Simple, clear target for the upcoming days.

Return exclusively a valid JSON object matching the requested schema. No markdown wrapping.`;

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

/**
 * Timeout wrapper for external API calls to avoid hanging requests
 */
const callWithTimeout = (promise, ms = 7000, errorMsg = 'AI request timed out') => {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(errorMsg));
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timer);
  });
};

/**
 * Generates simple, everyday, data-faithful advice without jargon
 */
const generateDataFaithfulAdvice = ({
  currentDay,
  daysInMonth,
  daysRemaining,
  monthName,
  flexibleSpent,
  flexibleRemaining,
  safeDailyAllowance,
  savingsTargetAmount,
  savingsPercent,
  sortedFlexibleCategories,
  flexibleExpenses,
  flexibleBudgetTotal,
}) => {
  const transactionCount = flexibleExpenses.length;
  const topCat = sortedFlexibleCategories[0]?.category || null;
  const topAmt = sortedFlexibleCategories[0]?.amount || 0;
  const otherCategories = sortedFlexibleCategories.filter((c) => c.category !== 'Healthcare');
  const healthItem = sortedFlexibleCategories.find((c) => c.category === 'Healthcare');
  const nonHealthCategories = sortedFlexibleCategories.filter((c) => c.category !== 'Healthcare');

  const daysAhead = Math.min(7, Math.max(1, daysRemaining));
  const budgetCap = Math.max(50, Math.round(safeDailyAllowance * daysAhead));

  const expectedDailyBudget = daysInMonth > 0 ? flexibleBudgetTotal / daysInMonth : 0;
  const actualDailyRate = currentDay > 0 ? flexibleSpent / currentDay : 0;
  const monthElapsedPercent = daysInMonth > 0 ? Math.round((currentDay / daysInMonth) * 100) : 0;
  const budgetSpentPercent = flexibleBudgetTotal > 0 ? Math.round((flexibleSpent / flexibleBudgetTotal) * 100) : 0;

  // Velocity States:
  // 1. Surplus: User is spending well below budget (e.g. spent only 29% when 83% of month elapsed, or remaining > budget)
  const isSurplus =
    flexibleRemaining > 0 &&
    (budgetSpentPercent <= monthElapsedPercent - 20 || (currentDay > 3 && actualDailyRate <= expectedDailyBudget * 0.75));

  // 2. Crisis: Over budget or burning cash at >1.5x speed with 5+ days remaining (e.g. ₹500 spent in 7 days out of ₹1,000)
  const isCrisis =
    flexibleRemaining <= 0 ||
    (currentDay >= 3 && daysRemaining >= 4 && actualDailyRate > expectedDailyBudget * 1.45);

  // 3. Caution: Pacing slightly fast (1.15x - 1.45x)
  const isCaution = !isCrisis && !isSurplus && actualDailyRate > expectedDailyBudget * 1.15;

  let tip1, tip2, tip3;

  const topSummary = sortedFlexibleCategories
    .slice(0, 2)
    .map((c) => `${c.category} ₹${c.amount.toFixed(0)}`)
    .join(', ');

  // ==================== 1. SURPLUS STATE (User has plenty of money left) ====================
  if (isSurplus) {
    const projectedBonusSavings = Math.max(
      0,
      Math.round(flexibleRemaining - actualDailyRate * daysRemaining)
    );

    tip1 = `Day ${currentDay} of ${daysInMonth}: You've spent only ₹${flexibleSpent.toFixed(0)} so far (${topSummary || 'daily needs'}). With ${daysRemaining} days left in ${monthName}, you have a massive cushion of ₹${Math.max(0, flexibleRemaining).toFixed(0)} left (Safe daily limit: ₹${Math.max(0, safeDailyAllowance).toFixed(0)}/day)!`;

    if (healthItem && nonHealthCategories.length > 0) {
      tip2 = `You are doing exceptionally well! Healthcare (₹${healthItem.amount.toFixed(0)}) is taken care of, and your spending on ${nonHealthCategories[0].category} (₹${nonHealthCategories[0].amount.toFixed(0)}) is completely reasonable and well within budget. You don't need to cut back—at your current pace (~₹${Math.round(actualDailyRate)}/day), you are on track to finish with over ₹${projectedBonusSavings} in extra bonus savings beyond your ₹${savingsTargetAmount} goal!`;
    } else {
      tip2 = `You are in complete control of your budget! Your everyday purchases (${topCat || 'daily spending'}) are very low. You don't need to cut back—if you keep spending at your current rate (~₹${Math.round(actualDailyRate)}/day), you will finish ${monthName} with an extra ₹${projectedBonusSavings} in bonus savings beyond your ₹${savingsTargetAmount} goal!`;
    }

    tip3 = `Plan for the next ${daysAhead} days: You have a comfortable cushion of ₹${Math.max(0, safeDailyAllowance).toFixed(0)}/day. Continue your mindful spending, and any leftover cash at month-end will go directly into your savings!`;
  }
  // ==================== 2. CRISIS STATE (Burning money too fast, e.g. 50% in 7 days) ====================
  else if (isCrisis) {
    const daysUntilBroke = actualDailyRate > 0 ? Math.max(1, Math.round(flexibleRemaining / actualDailyRate)) : 0;

    tip1 = `🚨 Urgent Budget Alert: Day ${currentDay} of ${daysInMonth}: You have already spent ${budgetSpentPercent}% of your monthly budget (₹${flexibleSpent.toFixed(0)}) in just ${currentDay} days! At this speed (~₹${Math.round(actualDailyRate)}/day), your money will be completely gone in about ${daysUntilBroke} days with ${daysRemaining} days still left in ${monthName}.`;

    if (healthItem) {
      tip2 = `Stop the financial drain: Don't restrict healthcare (₹${healthItem.amount.toFixed(0)}). But you must put an immediate freeze on ${nonHealthCategories[0]?.category || 'discretionary purchases'} (₹${nonHealthCategories[0]?.amount.toFixed(0) || 0}). I am with you to manage this—we need to hit the brakes now to prevent a severe month-end crisis.`;
    } else {
      tip2 = `Stop the financial drain: Your biggest expense is ${topCat} (₹${topAmt.toFixed(0)}). I am with you to manage this—you should put an immediate freeze on non-essential ${topCat} purchases starting today to protect yourself from running out of money.`;
    }

    tip3 = `Emergency Rescue Plan: For the next ${daysAhead} days, keep all everyday purchases strictly below ₹${budgetCap} total (maximum ₹${Math.max(0, Math.round(safeDailyAllowance))}/day). Stick to this limit and we will guide you safely back on track.`;
  }
  // ==================== 3. CAUTION STATE (Pacing slightly fast) ====================
  else if (isCaution) {
    tip1 = `Day ${currentDay} of ${daysInMonth}: You spent ₹${flexibleSpent.toFixed(0)} so far (${topSummary}). You are spending slightly faster than planned. You have ₹${Math.max(0, flexibleRemaining).toFixed(0)} left for the remaining ${daysRemaining} days (Safe daily limit: ₹${Math.max(0, safeDailyAllowance).toFixed(0)}/day).`;

    if (healthItem) {
      tip2 = `Don't restrict your healthcare expenses (₹${healthItem.amount.toFixed(0)}). Instead, slow down on ${nonHealthCategories[0]?.category || 'everyday purchases'} (₹${nonHealthCategories[0]?.amount.toFixed(0) || 0}) to bring your budget back into the safe zone.`;
    } else {
      tip2 = `Your highest spending is on ${topCat} (₹${topAmt.toFixed(0)}). Reducing spending here over the next few days will help bring you back into the safe zone.`;
    }

    tip3 = `Plan for the next ${daysAhead} days: Set a cap on everyday spending at ₹${budgetCap} total (about ₹${Math.round(safeDailyAllowance)}/day) to get back on track.`;
  }
  // ==================== 4. BALANCED / ON TRACK STATE ====================
  else {
    if (transactionCount === 0) {
      tip1 = `Day ${currentDay} of ${daysInMonth}: You haven't made any daily purchases yet. With ${daysRemaining} days left in ${monthName}, your full daily budget of ₹${flexibleBudgetTotal.toFixed(0)} is untouched (Safe daily limit: ₹${Math.max(0, safeDailyAllowance).toFixed(0)}/day) to hit your ₹${savingsTargetAmount} savings goal.`;
      tip2 = `You have zero extra expenses so far! Keep this habit going, stay within ₹${Math.round(safeDailyAllowance)}/day for daily needs, and put any money left straight into your savings.`;
      tip3 = `Plan for the next ${daysAhead} days: Keep your total daily spending below ₹${budgetCap} (₹${Math.round(safeDailyAllowance)}/day) so you finish ${monthName} with a positive savings balance.`;
    } else {
      tip1 = `Day ${currentDay} of ${daysInMonth}: You spent ₹${flexibleSpent.toFixed(0)} on everyday purchases (${topSummary}). With ${daysRemaining} days left in ${monthName}, you have ₹${Math.max(0, flexibleRemaining).toFixed(0)} left (Safe daily limit: ₹${Math.max(0, safeDailyAllowance).toFixed(0)}/day).`;

      if (healthItem) {
        if (nonHealthCategories.length >= 1) {
          tip2 = `Healthcare (₹${healthItem.amount.toFixed(0)}) is essential, so don't cut it. Your spending on ${nonHealthCategories[0].category} (₹${nonHealthCategories[0].amount.toFixed(0)}) is in healthy control—keep staying within ₹${Math.round(safeDailyAllowance)}/day to hit your ₹${savingsTargetAmount} savings goal.`;
        } else {
          tip2 = `Healthcare (₹${healthItem.amount.toFixed(0)}) is your only expense so far and it's essential, so don't cut it. Since you haven't spent on any other categories yet, keep your upcoming daily spending within ₹${Math.round(safeDailyAllowance)}/day to protect your ₹${savingsTargetAmount} savings.`;
        }
      } else if (sortedFlexibleCategories.length >= 2) {
        tip2 = `Your spending is balanced and on track. Your highest areas are ${sortedFlexibleCategories[0].category} (₹${sortedFlexibleCategories[0].amount.toFixed(0)}) and ${sortedFlexibleCategories[1].category} (₹${sortedFlexibleCategories[1].amount.toFixed(0)}). Staying within your ₹${Math.round(safeDailyAllowance)}/day limit will guarantee your savings goal.`;
      } else {
        tip2 = `${topCat} is your main spending area at ₹${topAmt.toFixed(0)}. Keep daily spending in this category below ₹${Math.max(20, Math.round(safeDailyAllowance * 0.5))}/day for the remaining ${daysRemaining} days to finish with extra savings.`;
      }

      tip3 = `Plan for the next ${daysAhead} days: Keep your everyday purchases below ₹${budgetCap} total (about ₹${Math.round(safeDailyAllowance)}/day) to smoothly reach your month-end goal.`;
    }
  }

  return [tip1, tip2, tip3];
};

/**
 * Generates an AI-driven monthly financial health report using Google Gemini or algorithmic pacing
 */
export const generateFinancialReport = async (month, expenses, userBudget = null) => {
  if (!expenses || expenses.length === 0) {
    const error = new Error('No expenses provided for financial analysis');
    error.status = 400;
    throw error;
  }

  const [yearNum, monthNum] = month.split('-').map(Number);
  const monthName = MONTH_NAMES[monthNum - 1] || month;
  const daysInMonth = new Date(yearNum, monthNum, 0).getDate();

  const now = new Date();
  const isCurrentMonth = now.getFullYear() === yearNum && now.getMonth() + 1 === monthNum;
  const currentDay = isCurrentMonth ? Math.min(now.getDate(), daysInMonth) : daysInMonth;
  const daysRemaining = Math.max(0, daysInMonth - currentDay);

  // Budget parameters
  const monthlyIncome = userBudget?.monthly_income ? Number(userBudget.monthly_income) : 3000;
  const savingsPercent = userBudget?.savings_target_percentage !== undefined ? Number(userBudget.savings_target_percentage) : 20;
  const savingsTargetAmount = Math.round(monthlyIncome * (savingsPercent / 100));

  const fixedBills = Array.isArray(userBudget?.fixed_bills) ? userBudget.fixed_bills : [];
  const fixedBillsTotal = fixedBills.reduce((acc, curr) => acc + Number(curr.amount || 0), 0);

  // Flexible budget pool = Income - Savings Target - Fixed Bills
  const flexibleBudgetTotal = Math.max(0, monthlyIncome - savingsTargetAmount - fixedBillsTotal);

  // Separate transactions into fixed obligations vs flexible spending
  const fixedKeywords = fixedBills.map((b) => b.name.toLowerCase());
  const fixedCategories = ['Housing']; // Base rent is always fixed

  let fixedSpent = 0;
  let flexibleSpent = 0;
  const flexibleCategoryTotals = {};
  const flexibleExpenses = [];

  expenses.forEach((e) => {
    const amt = Number(e.amount || 0);
    const merchantLower = (e.merchant || '').toLowerCase();
    const isFixed =
      fixedCategories.includes(e.category) ||
      fixedKeywords.some((k) => k && merchantLower.includes(k));

    if (isFixed) {
      fixedSpent += amt;
    } else {
      flexibleSpent += amt;
      flexibleExpenses.push(e);
      flexibleCategoryTotals[e.category] = (flexibleCategoryTotals[e.category] || 0) + amt;
    }
  });

  const totalSpentAll = expenses.reduce((acc, curr) => acc + Number(curr.amount || 0), 0);
  const flexibleRemaining = flexibleBudgetTotal - flexibleSpent;
  const safeDailyAllowance = daysRemaining > 0 ? Math.max(0, flexibleRemaining / daysRemaining) : 0;

  const expectedDailyBudget = daysInMonth > 0 ? flexibleBudgetTotal / daysInMonth : 0;
  const actualDailyRate = currentDay > 0 ? flexibleSpent / currentDay : 0;
  const monthElapsedPercent = daysInMonth > 0 ? Math.round((currentDay / daysInMonth) * 100) : 0;
  const budgetSpentPercent = flexibleBudgetTotal > 0 ? Math.round((flexibleSpent / flexibleBudgetTotal) * 100) : 0;

  // Determine pacing and velocity status
  const isSurplus =
    flexibleRemaining > 0 &&
    (budgetSpentPercent <= monthElapsedPercent - 20 || (currentDay > 3 && actualDailyRate <= expectedDailyBudget * 0.75));

  const isCrisis =
    flexibleRemaining <= 0 ||
    (currentDay >= 3 && daysRemaining >= 4 && actualDailyRate > expectedDailyBudget * 1.45);

  let pacingStatus = 'on_track';
  if (flexibleRemaining <= 0) {
    pacingStatus = 'deficit';
  } else if (isCrisis) {
    pacingStatus = 'crisis';
  } else if (daysRemaining > 0 && currentDay > 0 && actualDailyRate > expectedDailyBudget * 1.15) {
    pacingStatus = 'caution';
  } else if (isSurplus) {
    pacingStatus = 'surplus';
  }

  // Sorted flexible categories strictly from user transactions
  const sortedFlexibleCategories = Object.entries(flexibleCategoryTotals)
    .map(([cat, amt]) => ({
      category: cat,
      amount: amt,
      percentage: flexibleSpent > 0 ? Number(((amt / flexibleSpent) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.amount - a.amount);

  // Category breakdown for flexible everyday spending (strictly excluding fixed bills & housing)
  const categoryBreakdown = Object.entries(flexibleCategoryTotals)
    .map(([category, amt]) => ({
      category,
      total_spent: Number(amt.toFixed(2)),
      percentage_of_total: flexibleSpent > 0 ? Number(((amt / flexibleSpent) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.total_spent - a.total_spent);

  const flexibleAnalysisObject = {
    monthly_income: monthlyIncome,
    savings_target_percentage: savingsPercent,
    savings_target_amount: savingsTargetAmount,
    fixed_bills_total: fixedBillsTotal,
    flexible_budget_total: flexibleBudgetTotal,
    flexible_spent_so_far: Number(flexibleSpent.toFixed(2)),
    flexible_remaining: Number(flexibleRemaining.toFixed(2)),
    days_elapsed: currentDay,
    days_remaining: daysRemaining,
    safe_daily_allowance: Number(safeDailyAllowance.toFixed(2)),
    pacing_status: pacingStatus,
  };

  const apiKey = process.env.GEMINI_API_KEY;

  // Generate simple, data-grounded advice
  const fallbackTips = generateDataFaithfulAdvice({
    currentDay,
    daysInMonth,
    daysRemaining,
    monthName,
    flexibleSpent,
    flexibleRemaining,
    safeDailyAllowance,
    savingsTargetAmount,
    savingsPercent,
    fixedBillsTotal,
    sortedFlexibleCategories,
    flexibleExpenses,
    flexibleBudgetTotal,
  });

  // Simple waste / pacing observation strictly for categories the user actually spent on
  const waste = [];
  if (flexibleRemaining <= 0) {
    const overBy = Math.abs(flexibleRemaining);
    waste.push(`Daily budget limit reached: You have spent ₹${flexibleSpent.toFixed(0)} of your ₹${flexibleBudgetTotal.toFixed(0)} everyday budget. You are ₹${overBy.toFixed(0)} over, which is now dipping into your ₹${savingsTargetAmount.toFixed(0)} savings.`);
  } else if (isCrisis) {
    waste.push(`High spending speed: At your current rate (~₹${Math.round(actualDailyRate)}/day), your remaining budget of ₹${flexibleRemaining.toFixed(0)} will run out before month-end.`);
  } else if (pacingStatus === 'caution') {
    waste.push(`Spending pace is slightly higher than expected. Moderating daily purchases will help preserve your ₹${savingsTargetAmount.toFixed(0)} savings goal.`);
  }

  sortedFlexibleCategories.forEach((catItem) => {
    if (catItem.category === 'Food & Dining') {
      const diningVisits = flexibleExpenses.filter((e) => e.category === 'Food & Dining').length;
      if (diningVisits >= 3) {
        waste.push(`Frequent food & coffee purchases (${diningVisits} visits totaling ₹${catItem.amount.toFixed(2)}).`);
      }
    } else if (catItem.category === 'Shopping') {
      waste.push(`Shopping purchases total ₹${catItem.amount.toFixed(2)} (${catItem.percentage}% of your daily spending).`);
    } else if (catItem.category === 'Entertainment') {
      waste.push(`Entertainment purchases total ₹${catItem.amount.toFixed(2)} (${catItem.percentage}% of your daily spending).`);
    }
  });

  if (waste.length === 0 && sortedFlexibleCategories.length > 0) {
    const top = sortedFlexibleCategories[0];
    if (top.category !== 'Healthcare') {
      waste.push(`${top.category} is your highest daily spending area at ₹${top.amount.toFixed(2)}.`);
    }
  }

  // Algorithmic Fallback Engine
  if (!apiKey || apiKey === 'replace_with_your_gemini_api_key') {
    console.warn('💡 Generating simple, friendly financial advice via pacing engine.');

    return {
      total_analyzed_amount: Number(flexibleSpent.toFixed(2)),
      category_breakdown: categoryBreakdown,
      unnecessary_spending_identified: waste,
      actionable_tips: fallbackTips,
      flexible_analysis: flexibleAnalysisObject,
      fixed_obligations_summary: fixedBills,
    };
  }

  // Gemini AI Prompt Integration with Strict Anti-Hallucination & Simple Language Constraints
  const presentCategories = sortedFlexibleCategories.map((c) => c.category);

  const budgetPromptContext = {
    month: monthName,
    days_in_month: daysInMonth,
    current_day: currentDay,
    days_remaining: daysRemaining,
    monthly_income: monthlyIncome,
    savings_target_percentage: savingsPercent,
    savings_target_amount: savingsTargetAmount,
    fixed_bills_total: fixedBillsTotal,
    flexible_budget_total: flexibleBudgetTotal,
    flexible_spent_so_far: flexibleSpent,
    flexible_remaining: flexibleRemaining,
    safe_daily_allowance: safeDailyAllowance,
    velocity_status: isSurplus ? 'HIGH_SURPLUS' : isCrisis ? 'CRISIS_OVERSPENDING' : pacingStatus,
    flexible_transactions: flexibleExpenses.map((e) => ({
      amount: Number(e.amount),
      merchant: e.merchant,
      category: e.category,
      date: e.expense_date,
    })),
  };

  const prompt = `Analyze this user's monthly spending using simple, friendly, everyday language (NO jargon like "discretionary", "runway", "triage"):
${JSON.stringify(budgetPromptContext, null, 2)}

Provide a JSON object adhering to the schema:
1. total_analyzed_amount (number)
2. category_breakdown (array of { category, total_spent, percentage_of_total })
3. unnecessary_spending_identified: array of simple observations. ONLY mention categories in active_categories_only (${presentCategories.join(', ') || 'None'}).
4. actionable_tips: EXACTLY 3 simple, practical tips:
   - Tip 1: Tell them what they spent in the ${currentDay} days so far, days left (${daysRemaining}), and safe daily limit (₹${Math.round(safeDailyAllowance)}/day).
   - Tip 2: ADAPT TO VELOCITY_STATUS!
     * If HIGH_SURPLUS: Praise their discipline! DO NOT tell them to cut back on small reasonable purchases (like ₹50 transportation). Tell them they are way ahead and will finish with extra bonus savings!
     * If CRISIS_OVERSPENDING: Sound an urgent wake-up alarm! Warn them that at this pace they will run out of money before month ends. Tell them to freeze their top non-essential expense, while reassuring them: "I am with you to manage this."
     * If CAUTION/ON_TRACK: Give targeted advice. NEVER tell them to restrict Healthcare!
   - Tip 3: A simple plan for the next few days with a clear rupee spending limit. NEVER tell them to cap or restrict Healthcare; only cap non-health categories!`;



  try {
    const ai = new GoogleGenAI({ apiKey });
    const candidateModels = ['gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-flash-latest'];

    let responseText = '';
    let lastError = null;

    for (const modelName of candidateModels) {
      try {
        const response = await callWithTimeout(
          ai.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              systemInstruction: SYSTEM_INSTRUCTION,
              responseMimeType: 'application/json',
            },
          }),
          7000,
          `Model ${modelName} timed out after 7s`
        );

        responseText = response.text?.trim() || '';
        if (responseText) {
          console.log(`🤖 Successfully generated AI financial report using Google Gemini (${modelName})`);
          break;
        }
      } catch (modelErr) {
        lastError = modelErr;
        console.warn(`Model ${modelName} unavailable or timed out, trying next candidate:`, modelErr.message?.slice(0, 100));
      }
    }

    if (!responseText) {
      throw lastError || new Error('Empty response received from AI advisor service');
    }

    const cleanedJson = responseText
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    const parsedData = JSON.parse(cleanedJson);

    // Normalize tips and observations if the AI model output objects instead of strings
    if (Array.isArray(parsedData.actionable_tips)) {
      parsedData.actionable_tips = parsedData.actionable_tips.map((t) => {
        if (typeof t === 'string') return t;
        if (typeof t === 'object' && t !== null) {
          return t.tip || t.description || t.text || t.content || Object.values(t).join(' - ');
        }
        return String(t);
      });
    }
    if (Array.isArray(parsedData.unnecessary_spending_identified)) {
      parsedData.unnecessary_spending_identified = parsedData.unnecessary_spending_identified.map((u) => {
        if (typeof u === 'string') return u;
        if (typeof u === 'object' && u !== null) {
          return u.observation || u.text || u.description || Object.values(u).join(' - ');
        }
        return String(u);
      });
    }

    parsedData.flexible_analysis = flexibleAnalysisObject;
    parsedData.fixed_obligations_summary = fixedBills.map((b) => ({
      name: b.name,
      amount: Number(b.amount || 0),
      category: b.category || 'Miscellaneous',
    }));

    const validationResult = AIInsightSchema.safeParse(parsedData);
    if (!validationResult.success) {
      console.error('AI JSON response failed schema validation:', validationResult.error.errors);
      throw new Error('AI analysis output did not adhere to required financial health schema');
    }

    return validationResult.data;
  } catch (err) {
    console.warn('Gemini call failed, falling back to data-faithful pacing report:', err.message);

    return {
      total_analyzed_amount: Number(flexibleSpent.toFixed(2)),
      category_breakdown: categoryBreakdown,
      unnecessary_spending_identified: waste,
      actionable_tips: fallbackTips,
      flexible_analysis: flexibleAnalysisObject,
      fixed_obligations_summary: fixedBills,
    };
  }
};

/**
 * Interactive Chat with Google Gemini Financial Advisor
 */
export const chatWithFinancialAdvisor = async ({
  userMessage,
  conversationHistory = [],
  month,
  expenses = [],
  userBudget = null,
  userName = 'User',
}) => {
  if (!userMessage || !userMessage.trim()) {
    throw new Error('Message is required');
  }

  const apiKey = process.env.GEMINI_API_KEY;

  const [yearNum, monthNum] = (month || new Date().toISOString().slice(0, 7)).split('-').map(Number);
  const monthName = MONTH_NAMES[monthNum - 1] || month;
  const daysInMonth = new Date(yearNum, monthNum, 0).getDate();
  const now = new Date();
  const isCurrentMonth = now.getFullYear() === yearNum && now.getMonth() + 1 === monthNum;
  const currentDay = isCurrentMonth ? Math.min(now.getDate(), daysInMonth) : daysInMonth;
  const daysRemaining = Math.max(0, daysInMonth - currentDay);

  const hasConfiguredBudget = !!(userBudget && Number(userBudget.monthly_income) > 0);
  const monthlyIncome = hasConfiguredBudget ? Number(userBudget.monthly_income) : null;
  const savingsPercent = hasConfiguredBudget && userBudget.savings_target_percentage !== undefined
    ? Number(userBudget.savings_target_percentage)
    : null;
  const savingsTargetAmount = hasConfiguredBudget ? Math.round(monthlyIncome * (savingsPercent / 100)) : null;

  const fixedBills = Array.isArray(userBudget?.fixed_bills) ? userBudget.fixed_bills : [];
  const fixedBillsTotal = fixedBills.reduce((acc, curr) => acc + Number(curr.amount || 0), 0);
  const flexibleBudgetTotal = hasConfiguredBudget
    ? Math.max(0, monthlyIncome - savingsTargetAmount - fixedBillsTotal)
    : null;

  const fixedKeywords = fixedBills.map((b) => (b.name || '').toLowerCase());
  const fixedCategories = ['Housing'];

  let flexibleSpent = 0;
  const categoryTotals = {};

  expenses.forEach((e) => {
    const amt = Number(e.amount || 0);
    const mLower = (e.merchant || '').toLowerCase();
    const isFixed = fixedCategories.includes(e.category) || fixedKeywords.some((k) => k && mLower.includes(k));
    if (!isFixed) {
      flexibleSpent += amt;
      categoryTotals[e.category] = (categoryTotals[e.category] || 0) + amt;
    }
  });

  const flexibleRemaining = hasConfiguredBudget ? flexibleBudgetTotal - flexibleSpent : null;
  const safeDailyAllowance = hasConfiguredBudget && daysRemaining > 0
    ? Math.max(0, flexibleRemaining / daysRemaining)
    : 0;

  const financialContext = {
    user_name: userName,
    month: monthName,
    days_in_month: daysInMonth,
    current_day: currentDay,
    days_remaining: daysRemaining,
    budget_configured: hasConfiguredBudget,
    ...(hasConfiguredBudget
      ? {
          monthly_income: `₹${monthlyIncome}`,
          savings_goal: `₹${savingsTargetAmount} (${savingsPercent}%)`,
          fixed_bills_total: `₹${fixedBillsTotal}`,
          fixed_bills_list: fixedBills.map((b) => `${b.name}: ₹${b.amount}`),
          daily_spending_budget: `₹${flexibleBudgetTotal.toFixed(0)}`,
          daily_spent_so_far: `₹${flexibleSpent.toFixed(0)}`,
          money_left_for_daily_needs: `₹${flexibleRemaining.toFixed(0)}`,
          safe_daily_limit: `₹${Math.round(safeDailyAllowance)}/day`,
        }
      : {
          budget_status: 'Not configured yet. User has not entered monthly income or runway target.',
          total_spent_this_month: `₹${flexibleSpent.toFixed(0)}`,
        }),
    spending_by_category: categoryTotals,
    recent_transactions: expenses.slice(0, 10).map((e) => `${e.expense_date}: ₹${e.amount} at ${e.merchant} (${e.category})`),
  };

  const systemInstruction = `You are a supportive, highly intelligent personal financial assistant powered by Google Gemini.
You are chatting directly with "${userName}".

STRICT IDENTITY & PRIVACY INVARIANTS:
1. The user's name is "${userName}". Address them as ${userName} (e.g. "Hello ${userName}!").
2. NEVER, under ANY circumstances, call the user "Arjun" or refer to anyone else unless the user's name is actually Arjun. Each user's financial profile is completely private and isolated.
3. You have real-time access to ${userName}'s exact numbers for ${monthName}:
${JSON.stringify(financialContext, null, 2)}

COMMUNICATION & ADVISORY RULES:
1. Speak in a friendly, empathetic, personal tone.
2. If the user has not configured a budget yet (budget_configured: false), do NOT invent fake numbers. Tell ${userName} that they can set up their monthly income and runway target anytime via the 'Set Up Monthly Budget' button on the dashboard to unlock automatic safe daily limits.
3. If they spent on Healthcare (an essential need), never tell them to cut or restrict healthcare!
4. If they have extra money left or are staying on track, celebrate their discipline!
5. Keep responses direct, readable, and practical. Always use the ₹ symbol for currency.`;

  if (apiKey && apiKey !== 'replace_with_your_gemini_api_key') {
    try {
      const ai = new GoogleGenAI({ apiKey });
      const candidateModels = ['gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-flash-latest'];

      // Ensure multi-turn conversation starts with a 'user' message as required by Gemini API
      const contents = [];
      let hasUserStarted = false;

      if (Array.isArray(conversationHistory)) {
        conversationHistory.slice(-8).forEach((h) => {
          if (!h.text || !h.text.trim()) return;
          if (!hasUserStarted && h.role === 'model') {
            return; // Skip initial AI greeting so first turn is user
          }
          hasUserStarted = true;
          contents.push({
            role: h.role === 'model' ? 'model' : 'user',
            parts: [{ text: h.text.trim() }],
          });
        });
      }

      contents.push({
        role: 'user',
        parts: [{ text: userMessage.trim() }],
      });

      for (const model of candidateModels) {
        try {
          const response = await callWithTimeout(
            ai.models.generateContent({
              model,
              contents,
              config: {
                systemInstruction,
              },
            }),
            7000,
            `Chat model ${model} timed out after 7s`
          );

          const replyText = response.text?.trim();
          if (replyText) {
            return { reply: replyText, model_used: model };
          }
        } catch (err) {
          console.warn(`Chat model ${model} unavailable or timed out:`, err.message?.slice(0, 100));
        }
      }
    } catch (apiErr) {
      console.warn('Gemini chat failed, using fallback assistant reply:', apiErr.message);
    }
  }

  // Algorithmic Fallback response if API is unreachable
  if (!hasConfiguredBudget) {
    return {
      reply: `Hello ${userName}! For ${monthName}, you have spent ₹${flexibleSpent.toFixed(0)} on everyday purchases so far. You haven't set up your monthly income and savings target yet—you can set it up anytime on your dashboard to unlock your personalized Safe Daily Limit! What would you like to explore?`,
      model_used: 'local_engine',
    };
  }

  return {
    reply: `Hello ${userName}! Here is where you stand for ${monthName}: You have spent ₹${flexibleSpent.toFixed(0)} on everyday purchases out of your ₹${flexibleBudgetTotal.toFixed(0)} daily budget. With ${daysRemaining} days left, your safe daily limit is ₹${Math.round(safeDailyAllowance)}/day to protect your ₹${savingsTargetAmount} savings goal. What else would you like to explore?`,
    model_used: 'local_engine',
  };
};

export const VALID_SCANNER_CATEGORIES = [
  'Housing',
  'Transportation',
  'Food & Dining',
  'Utilities',
  'Entertainment',
  'Healthcare',
  'Shopping',
  'Personal Care',
  'Miscellaneous',
];

const MONTH_MAP = {
  // English
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
  // Spanish
  ene: '01', enero: '01',
  febrero: '02',
  marzo: '03',
  abr: '04', abril: '04',
  mayo: '05',
  junio: '06',
  julio: '07',
  agosto: '08',
  septiembre: '09',
  octubre: '10',
  noviembre: '11',
  dic: '12', diciembre: '12',
  // French
  janv: '01', janvier: '01',
  fevr: '02', fevrier: '02', 'févr': '02', 'février': '02',
  mars: '03',
  avril: '04',
  juillet: '07',
  aout: '08', 'août': '08',
  decembre: '12', 'déc': '12', 'décembre': '12',
  // German
  januar: '01',
  februar: '02',
  maerz: '03', 'mär': '03', 'märz': '03',
  okt: '10', oktober: '10',
  dez: '12', dezember: '12',
};

/**
 * Validates that year, month, and day represent an actual valid calendar date.
 * Handles leap years (e.g. Feb 29 in 2024 vs 2023) and variable month lengths (28-31 days).
 */
export const isValidCalendarDate = (year, month, day) => {
  const y = parseInt(year, 10);
  const m = parseInt(month, 10);
  const d = parseInt(day, 10);
  if (isNaN(y) || isNaN(m) || isNaN(d)) return false;
  if (y < 1900 || y > 2100) return false;
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() + 1 === m &&
    dt.getUTCDate() === d
  );
};

/**
 * Robust date parser supporting ISO, DD Mon YYYY, Mon DD YYYY, DD/MM/YYYY, MM/DD/YYYY, etc.
 * Supports date-and-time combinations (e.g. "26/02/2024 12:38:32") by isolating the date part
 * without allowing the time component to trigger false format warnings.
 * Preserves the original raw value verbatim for transparency and debugging.
 * Never silently defaults missing or ambiguous dates to today's date.
 * Explicitly flags ambiguous dates, relative timestamps, and inferred years.
 */
export const parseScannedDate = (rawDate, currentYear = 2026) => {
  if (!rawDate || typeof rawDate !== 'string') {
    return {
      date: '',
      raw_date: '',
      is_date_confident: false,
      date_status: 'unreadable',
      date_review_reason: 'Date unclear or not visible — please confirm',
    };
  }

  const trimmed = rawDate.trim();
  if (!trimmed) {
    return {
      date: '',
      raw_date: '',
      is_date_confident: false,
      date_status: 'unreadable',
      date_review_reason: 'Date unclear or not visible — please confirm',
    };
  }

  // 1. Check for relative time indicators (e.g. "1 min ago", "2 hours ago", "Yesterday", "just now")
  const isRelative = /\b(min|mins|minute|minutes|hour|hours|sec|second|seconds|ago|yesterday|today|just now)\b/i.test(trimmed);
  if (isRelative) {
    return {
      date: '',
      raw_date: trimmed,
      is_date_confident: false,
      date_status: 'relative',
      date_review_reason: `Relative timestamp ("${trimmed}") — please confirm exact transaction date`,
    };
  }

  // 2. Isolate date component by safely stripping any trailing or leading clock time.
  // Preserves original raw_date for transparency and auditability.
  // Handles:
  // - Trailing ISO time: T12:38:32 or T12:38:32.123Z or T12:38:32+05:30
  // - Trailing time with space/comma/at/@: " 12:38:32", " 12:38:32 PM", ", 12:38 PM", " at 12:38", " 14:30:00 IST"
  // - Leading time: "12:38:32 26/02/2024", "12:38 PM, 26/02/2024"
  let datePart = trimmed
    .replace(/T\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/i, '')
    .replace(/(?:[,\s]+(?:at|@)?[,\s]*|\s+)\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:\s*[aApP][mM])?(?:\s*(?:[A-Za-z]{2,4}|[+-]\d{2}:?\d{2}))?$/i, '')
    .replace(/^\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:\s*[aApP][mM])?(?:[,\s]+(?:at|@)?[,\s]*|\s+)/i, '')
    .trim();

  if (!datePart) datePart = trimmed;

  // 3. Strict ISO: YYYY-MM-DD
  const isoMatch = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (isValidCalendarDate(y, m, d)) {
      return {
        date: datePart,
        raw_date: trimmed,
        is_date_confident: true,
        date_status: 'extracted',
        date_review_reason: null,
      };
    } else {
      return {
        date: '',
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'unreadable',
        date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
      };
    }
  }

  // 4. ISO with slashes or dots: YYYY/MM/DD or YYYY.MM.DD
  const isoSlashMatch = datePart.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/);
  if (isoSlashMatch) {
    const y = parseInt(isoSlashMatch[1], 10);
    const m = parseInt(isoSlashMatch[2], 10);
    const d = parseInt(isoSlashMatch[3], 10);
    if (isValidCalendarDate(y, m, d)) {
      const dayStr = String(d).padStart(2, '0');
      const monthStr = String(m).padStart(2, '0');
      return {
        date: `${y}-${monthStr}-${dayStr}`,
        raw_date: trimmed,
        is_date_confident: true,
        date_status: 'extracted',
        date_review_reason: null,
      };
    } else {
      return {
        date: '',
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'unreadable',
        date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
      };
    }
  }

  // 5. Day Month Year with word month (e.g. "16 Oct 2026", "16 October 2026", "16-Oct-2026", "16/Oct/2026", "16-October-2026", "16-Oct-26")
  const dmyMatch = datePart.match(/^(\d{1,2})[\s/-]+([a-zA-Z\u00C0-\u017F]+)[\s/-]+(\d{2,4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const monthKey = dmyMatch[2].toLowerCase();
    let year = dmyMatch[3];
    if (year.length === 2) year = `20${year}`;
    const m = MONTH_MAP[monthKey];
    if (m) {
      if (isValidCalendarDate(year, m, day)) {
        return {
          date: `${year}-${m}-${day}`,
          raw_date: trimmed,
          is_date_confident: true,
          date_status: 'extracted',
          date_review_reason: null,
        };
      } else {
        return {
          date: '',
          raw_date: trimmed,
          is_date_confident: false,
          date_status: 'unreadable',
          date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
        };
      }
    }
  }

  // 6. Month Day Year with word month (e.g. "Oct 16, 2026", "October 16 2026", "Oct-16-2026")
  const mdyMatch = datePart.match(/^([a-zA-Z\u00C0-\u017F]+)[\s/-]+(\d{1,2}),?[\s/-]+(\d{2,4})$/);
  if (mdyMatch) {
    const monthKey = mdyMatch[1].toLowerCase();
    const day = mdyMatch[2].padStart(2, '0');
    let year = mdyMatch[3];
    if (year.length === 2) year = `20${year}`;
    const m = MONTH_MAP[monthKey];
    if (m) {
      if (isValidCalendarDate(year, m, day)) {
        return {
          date: `${year}-${m}-${day}`,
          raw_date: trimmed,
          is_date_confident: true,
          date_status: 'extracted',
          date_review_reason: null,
        };
      } else {
        return {
          date: '',
          raw_date: trimmed,
          is_date_confident: false,
          date_status: 'unreadable',
          date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
        };
      }
    }
  }

  // 7. Day Month without year (e.g. "16 Oct", "16 October", "16-Oct", "16/Oct")
  const dmNoYearMatch = datePart.match(/^(\d{1,2})[\s/-]+([a-zA-Z\u00C0-\u017F]+)$/);
  if (dmNoYearMatch) {
    const day = dmNoYearMatch[1].padStart(2, '0');
    const monthKey = dmNoYearMatch[2].toLowerCase();
    const m = MONTH_MAP[monthKey];
    if (m && isValidCalendarDate(currentYear, m, day)) {
      return {
        date: `${currentYear}-${m}-${day}`,
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'inferred_year',
        date_review_reason: `Year not visible on document — inferred ${currentYear}, please confirm`,
      };
    }
  }

  // 8. Month Day without year (e.g. "Oct 16", "October 16")
  const mdNoYearMatch = datePart.match(/^([a-zA-Z\u00C0-\u017F]+)[\s/-]+(\d{1,2})$/);
  if (mdNoYearMatch) {
    const monthKey = mdNoYearMatch[1].toLowerCase();
    const day = mdNoYearMatch[2].padStart(2, '0');
    const m = MONTH_MAP[monthKey];
    if (m && isValidCalendarDate(currentYear, m, day)) {
      return {
        date: `${currentYear}-${m}-${day}`,
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'inferred_year',
        date_review_reason: `Year not visible on document — inferred ${currentYear}, please confirm`,
      };
    }
  }

  // 9. Numeric DD/MM/YYYY, MM/DD/YYYY, DD-MM-YYYY, DD.MM.YYYY
  const numMatch = datePart.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (numMatch) {
    let d = parseInt(numMatch[1], 10);
    let m = parseInt(numMatch[2], 10);
    let y = numMatch[3];
    if (y.length === 2) y = `20${y}`;

    // Case 9A: Same day and month number (e.g. 05/05/2026 or 12/12/2024)
    // Day and Month are identical -> Unambiguous in both DD/MM and MM/DD!
    if (d === m && d >= 1 && d <= 12) {
      if (isValidCalendarDate(y, m, d)) {
        const dayStr = String(d).padStart(2, '0');
        const monthStr = String(m).padStart(2, '0');
        return {
          date: `${y}-${monthStr}-${dayStr}`,
          raw_date: trimmed,
          is_date_confident: true,
          date_status: 'extracted',
          date_review_reason: null,
        };
      }
    }

    // Case 9B: d > 12 && m <= 12 -> Unambiguously DD/MM/YYYY (e.g. 26/02/2024)
    if (d > 12 && m <= 12 && d <= 31) {
      if (isValidCalendarDate(y, m, d)) {
        const dayStr = String(d).padStart(2, '0');
        const monthStr = String(m).padStart(2, '0');
        return {
          date: `${y}-${monthStr}-${dayStr}`,
          raw_date: trimmed,
          is_date_confident: true,
          date_status: 'extracted',
          date_review_reason: null,
        };
      } else {
        return {
          date: '',
          raw_date: trimmed,
          is_date_confident: false,
          date_status: 'unreadable',
          date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
        };
      }
    }

    // Case 9C: m > 12 && d <= 12 -> Unambiguously MM/DD/YYYY (e.g. 02/26/2024)
    if (m > 12 && d <= 12 && m <= 31) {
      if (isValidCalendarDate(y, d, m)) {
        const dayStr = String(m).padStart(2, '0');
        const monthStr = String(d).padStart(2, '0');
        return {
          date: `${y}-${monthStr}-${dayStr}`,
          raw_date: trimmed,
          is_date_confident: true,
          date_status: 'extracted',
          date_review_reason: null,
        };
      } else {
        return {
          date: '',
          raw_date: trimmed,
          is_date_confident: false,
          date_status: 'unreadable',
          date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
        };
      }
    }

    // Case 9D: Both numbers <= 12 and distinct -> Ambiguous (e.g. 03/04/2026 or 04/05/2026)
    if (d <= 12 && m <= 12 && d >= 1 && m >= 1 && d !== m) {
      const dayStr = String(d).padStart(2, '0');
      const monthStr = String(m).padStart(2, '0');
      return {
        date: `${y}-${monthStr}-${dayStr}`,
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'ambiguous',
        date_review_reason: `Date "${trimmed}" is ambiguous (${d}/${m} vs ${m}/${d}) — please confirm`,
      };
    }

    // Case 9E: Invalid calendar numbers
    return {
      date: '',
      raw_date: trimmed,
      is_date_confident: false,
      date_status: 'unreadable',
      date_review_reason: `Invalid calendar date ("${trimmed}") — please confirm`,
    };
  }

  // 10. Numeric without year (e.g. "16/10", "16-10", "04/05")
  const numNoYearMatch = datePart.match(/^(\d{1,2})[/.-](\d{1,2})$/);
  if (numNoYearMatch) {
    const d = parseInt(numNoYearMatch[1], 10);
    const m = parseInt(numNoYearMatch[2], 10);
    if (d > 12 && m <= 12) {
      if (isValidCalendarDate(currentYear, m, d)) {
        return {
          date: `${currentYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
          raw_date: trimmed,
          is_date_confident: false,
          date_status: 'inferred_year',
          date_review_reason: `Year not visible on document — inferred ${currentYear}, please confirm`,
        };
      }
    }
    if (m > 12 && d <= 12) {
      if (isValidCalendarDate(currentYear, d, m)) {
        return {
          date: `${currentYear}-${String(d).padStart(2, '0')}-${String(m).padStart(2, '0')}`,
          raw_date: trimmed,
          is_date_confident: false,
          date_status: 'inferred_year',
          date_review_reason: `Year not visible on document — inferred ${currentYear}, please confirm`,
        };
      }
    }
    if (d <= 12 && m <= 12 && d >= 1 && m >= 1) {
      return {
        date: `${currentYear}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        raw_date: trimmed,
        is_date_confident: false,
        date_status: 'ambiguous',
        date_review_reason: `Date "${trimmed}" is ambiguous and missing year — please confirm`,
      };
    }
  }

  // Unrecognized string format
  return {
    date: '',
    raw_date: trimmed,
    is_date_confident: false,
    date_status: 'unreadable',
    date_review_reason: `Date format ("${trimmed}") unclear — please confirm`,
  };
};

/**
 * Robust currency and amount parser.
 * Handles standard dot-decimals, European comma-decimals (e.g. 14,50 or 1.250,50),
 * space thousands separators, and preserves foreign currency symbols without mislabeling as INR.
 */
export const parseScannedAmount = (rawInput, hintCurrency = 'INR') => {
  if (rawInput === null || rawInput === undefined || rawInput === '') {
    return {
      amount: 0,
      raw_amount: '',
      currency: hintCurrency || 'INR',
      is_amount_confident: false,
      amount_review_reason: 'Amount not confidently detected',
      currency_review_reason: null,
    };
  }

  if (typeof rawInput === 'number' && !isNaN(rawInput)) {
    const rounded = Math.round(rawInput * 100) / 100;
    const isPositive = rounded > 0;
    const curr = hintCurrency || 'INR';
    const isForeign = curr !== 'INR';
    return {
      amount: isPositive ? rounded : 0,
      raw_amount: String(rawInput),
      currency: curr,
      is_amount_confident: isPositive,
      amount_review_reason: isPositive ? null : 'Amount not confidently detected',
      currency_review_reason: isForeign
        ? `Foreign currency (${curr}) detected — please verify amount in your account currency.`
        : null,
    };
  }

  const rawStr = String(rawInput).trim();
  if (!rawStr) {
    return {
      amount: 0,
      raw_amount: '',
      currency: hintCurrency || 'INR',
      is_amount_confident: false,
      amount_review_reason: 'Amount not confidently detected',
      currency_review_reason: null,
    };
  }

  // 1. Detect Currency symbol or ISO code
  let detectedCurrency = hintCurrency || 'INR';
  if (/[$]|(?:usd)/i.test(rawStr)) {
    detectedCurrency = 'USD';
  } else if (/[€]|(?:eur)/i.test(rawStr)) {
    detectedCurrency = 'EUR';
  } else if (/[£]|(?:gbp)/i.test(rawStr)) {
    detectedCurrency = 'GBP';
  } else if (/[¥]|(?:jpy)/i.test(rawStr)) {
    detectedCurrency = 'JPY';
  } else if (/(?:aed|dhs|dh\b)/i.test(rawStr)) {
    detectedCurrency = 'AED';
  } else if (/(?:aud|a\$)/i.test(rawStr)) {
    detectedCurrency = 'AUD';
  } else if (/(?:cad|c\$)/i.test(rawStr)) {
    detectedCurrency = 'CAD';
  } else if (/(?:chf)/i.test(rawStr)) {
    detectedCurrency = 'CHF';
  } else if (/(?:sgd|s\$)/i.test(rawStr)) {
    detectedCurrency = 'SGD';
  } else if (/[₹]|(?:rs\.?|inr)/i.test(rawStr)) {
    detectedCurrency = 'INR';
  }

  // 2. Clean numeric string
  let numStr = rawStr
    .replace(/[₹$€£¥]/g, '')
    .replace(/\b(?:rs\.?|inr|usd|eur|gbp|jpy|aed|dhs|dh|aud|cad|chf|sgd)\b/gi, '')
    .trim();

  // Strip spaces between digits
  numStr = numStr.replace(/(\d)\s+(\d)/g, '$1$2');

  let cleanAmount = 0;

  // Case A: Both '.' and ',' present
  if (numStr.includes('.') && numStr.includes(',')) {
    const lastDot = numStr.lastIndexOf('.');
    const lastComma = numStr.lastIndexOf(',');
    if (lastDot > lastComma) {
      // 1,250.50 -> comma is thousands, dot is decimal
      const normalized = numStr.replace(/,/g, '');
      const match = normalized.match(/(?:^-)?\d+(?:\.\d+)?/);
      if (match) cleanAmount = parseFloat(match[0]);
    } else {
      // 1.250,50 -> dot is thousands, comma is decimal
      const normalized = numStr.replace(/\./g, '').replace(/,/g, '.');
      const match = normalized.match(/(?:^-)?\d+(?:\.\d+)?/);
      if (match) cleanAmount = parseFloat(match[0]);
    }
  }
  // Case B: Only ',' present
  else if (numStr.includes(',')) {
    const parts = numStr.split(',');
    // If exactly 1 comma and 2 digits after it (e.g. "14,50" or "125,99") -> decimal comma
    if (parts.length === 2 && parts[1].length === 2) {
      const normalized = parts[0] + '.' + parts[1];
      const match = normalized.match(/(?:^-)?\d+(?:\.\d+)?/);
      if (match) cleanAmount = parseFloat(match[0]);
    } else {
      // Thousands separator (e.g. 1,000 or 1,250,000)
      const normalized = numStr.replace(/,/g, '');
      const match = normalized.match(/(?:^-)?\d+(?:\.\d+)?/);
      if (match) cleanAmount = parseFloat(match[0]);
    }
  }
  // Case C: Standard dot or integer
  else {
    const match = numStr.match(/(?:^-)?\d+(?:\.\d+)?/);
    if (match) {
      cleanAmount = parseFloat(match[0]);
    }
  }

  const rounded = !isNaN(cleanAmount) && cleanAmount > 0 ? Math.round(cleanAmount * 100) / 100 : 0;
  const isConfident = rounded > 0;
  const isForeign = detectedCurrency && detectedCurrency !== 'INR';

  return {
    amount: rounded,
    raw_amount: rawStr,
    currency: detectedCurrency,
    is_amount_confident: isConfident,
    amount_review_reason: isConfident ? null : 'Amount not confidently detected',
    currency_review_reason: isForeign
      ? `Foreign currency (${detectedCurrency}) detected — please verify amount in your account currency.`
      : null,
  };
};

/**
 * Normalizes and validates Gemini Vision scanner output.
 * Handles single receipts, multi-transaction statement histories, legacy flat objects,
 * currency strings, missing fields, and partial extraction safely.
 * Never silently defaults missing or ambiguous dates to today's date.
 * Preserves raw extracted strings when normalization fails.
 */
export const normalizeScannedTransactions = (
  rawParsed,
  model = 'gemini',
  todayStr = new Date().toISOString().slice(0, 10)
) => {
  if (!rawParsed || typeof rawParsed !== 'object') {
    return {
      is_valid_transaction: false,
      document_type: 'unrelated',
      payment_status: 'unknown',
      detected_currency: 'INR',
      type: 'unrelated',
      transactions: [],
      transaction_count: 0,
      amount: 0,
      raw_amount: '',
      currency: 'INR',
      merchant: '',
      raw_merchant: '',
      category: 'Miscellaneous',
      expense_date: '',
      raw_date: '',
      notes: '',
      confidence: 'needs_review',
      is_ready: false,
      model_used: model,
    };
  }

  // Extract raw list of transaction objects
  let rawList = [];
  if (Array.isArray(rawParsed)) {
    rawList = rawParsed;
  } else if (Array.isArray(rawParsed.transactions)) {
    rawList = rawParsed.transactions;
  } else if (rawParsed.amount !== undefined || rawParsed.merchant !== undefined) {
    rawList = [rawParsed];
  }

  const currentYear = parseInt(todayStr.slice(0, 4), 10) || 2026;
  const docType = rawParsed.document_type || rawParsed.type || (rawList.length > 1 ? 'statement_history' : 'single_receipt');
  const paymentStatus = rawParsed.payment_status || 'paid';
  const docCurrency = rawParsed.detected_currency || null;

  const normalizedTransactions = rawList
    .map((item) => {
      if (!item || typeof item !== 'object') return null;

      // 1. Amount & Currency Normalization
      const rawAmountInput =
        item.raw_amount !== undefined && item.raw_amount !== null && String(item.raw_amount).trim() !== ''
          ? item.raw_amount
          : item.amount;
      const parsedAmount = parseScannedAmount(rawAmountInput, item.currency || docCurrency || 'INR');

      // 2. Merchant / Payee Normalization
      const rawMerchant = typeof item.raw_merchant === 'string' && item.raw_merchant.trim()
        ? item.raw_merchant.trim()
        : typeof item.merchant === 'string'
        ? item.merchant.trim()
        : typeof item.recipient === 'string'
        ? item.recipient.trim()
        : typeof item.payee === 'string'
        ? item.payee.trim()
        : '';
      const cleanMerchant = typeof item.merchant === 'string' && item.merchant.trim()
        ? item.merchant.trim().slice(0, 100)
        : rawMerchant.slice(0, 100);
      const merchant = cleanMerchant;
      const hasValidMerchant = merchant.length > 0;
      let merchantReviewReason = null;
      if (!hasValidMerchant) {
        merchantReviewReason = 'Merchant name needs review';
      }

      // 3. Category Normalization with Multi-lingual Keywords
      let category = typeof item.category === 'string' ? item.category.trim() : '';
      let categoryReviewReason = null;
      if (!VALID_SCANNER_CATEGORIES.includes(category)) {
        const lowerCat = (category + ' ' + (item.category_hint || '') + ' ' + (item.line_items_summary || '') + ' ' + merchant).toLowerCase();
        if (
          lowerCat.includes('food') || lowerCat.includes('dining') || lowerCat.includes('restaurant') ||
          lowerCat.includes('cafe') || lowerCat.includes('swiggy') || lowerCat.includes('zomato') ||
          lowerCat.includes('bäckerei') || lowerCat.includes('lebensmittel') || lowerCat.includes('alimentación') ||
          lowerCat.includes('comida') || lowerCat.includes('boulangerie') || lowerCat.includes('pizza') ||
          lowerCat.includes('burger') || lowerCat.includes('coffee') || lowerCat.includes('tea') || lowerCat.includes('grocery')
        ) {
          category = 'Food & Dining';
        } else if (
          lowerCat.includes('transport') || lowerCat.includes('travel') || lowerCat.includes('fuel') ||
          lowerCat.includes('petrol') || lowerCat.includes('gas') || lowerCat.includes('cab') ||
          lowerCat.includes('uber') || lowerCat.includes('ola') || lowerCat.includes('metro') ||
          lowerCat.includes('flight') || lowerCat.includes('train') || lowerCat.includes('ticket') ||
          lowerCat.includes('bahn') || lowerCat.includes('fahrkarte') || lowerCat.includes('bus') ||
          lowerCat.includes('transit') || lowerCat.includes('airline') || lowerCat.includes('boarding')
        ) {
          category = 'Transportation';
        } else if (
          lowerCat.includes('shop') || lowerCat.includes('store') || lowerCat.includes('mart') ||
          lowerCat.includes('amazon') || lowerCat.includes('flipkart') || lowerCat.includes('clothing') ||
          lowerCat.includes('retail') || lowerCat.includes('supermarkt') || lowerCat.includes('supermarket') ||
          lowerCat.includes('tienda') || lowerCat.includes('boutique')
        ) {
          category = 'Shopping';
        } else if (
          lowerCat.includes('health') || lowerCat.includes('medical') || lowerCat.includes('pharma') ||
          lowerCat.includes('doctor') || lowerCat.includes('hospital') || lowerCat.includes('clinic') ||
          lowerCat.includes('apollo') || lowerCat.includes('apotheke') || lowerCat.includes('pharmacie')
        ) {
          category = 'Healthcare';
        } else if (
          lowerCat.includes('entertain') || lowerCat.includes('movie') || lowerCat.includes('game') ||
          lowerCat.includes('netflix') || lowerCat.includes('ott') || lowerCat.includes('cinema') ||
          lowerCat.includes('kino') || lowerCat.includes('ticketmaster') || lowerCat.includes('concert')
        ) {
          category = 'Entertainment';
        } else if (
          lowerCat.includes('utilit') || lowerCat.includes('electric') || lowerCat.includes('water') ||
          lowerCat.includes('gas') || lowerCat.includes('recharge') || lowerCat.includes('bill') ||
          lowerCat.includes('broadband') || lowerCat.includes('phone') || lowerCat.includes('power') ||
          lowerCat.includes('strom') || lowerCat.includes('wasser')
        ) {
          category = 'Utilities';
        } else if (
          lowerCat.includes('rent') || lowerCat.includes('housing') || lowerCat.includes('maintenance') ||
          lowerCat.includes('miete') || lowerCat.includes('loyer')
        ) {
          category = 'Housing';
        } else if (
          lowerCat.includes('care') || lowerCat.includes('salon') || lowerCat.includes('fitness') ||
          lowerCat.includes('gym') || lowerCat.includes('spa') || lowerCat.includes('coiffeur')
        ) {
          category = 'Personal Care';
        } else {
          category = 'Miscellaneous';
          if (!category) {
            categoryReviewReason = 'Category could not be confidently determined';
          }
        }
      }

      // 4. Date Normalization without Silent Fallback
      const rawDateInput = typeof item.raw_date === 'string'
        ? item.raw_date
        : typeof item.expense_date === 'string'
        ? item.expense_date
        : typeof item.date === 'string'
        ? item.date
        : '';
      const parsedDate = parseScannedDate(rawDateInput, currentYear);

      // 5. Payment Status Check (e.g. unpaid invoice, estimate, quote)
      const itemPaymentStatus = item.payment_status || paymentStatus;
      let paymentReviewReason = null;
      const isUnpaid = itemPaymentStatus === 'unpaid' || itemPaymentStatus === 'pending' || itemPaymentStatus === 'estimate' || itemPaymentStatus === 'quote';
      if (isUnpaid) {
        paymentReviewReason = 'Document appears to be an unpaid bill or estimate — please confirm if paid';
      }

      // 6. Notes, Reference ID & Financial Evidence
      const notes = typeof item.notes === 'string' ? item.notes.trim().slice(0, 255) : '';
      const referenceId = typeof item.reference_id === 'string' ? item.reference_id.trim().slice(0, 100) : '';
      const subtotal = typeof item.subtotal === 'number' && !isNaN(item.subtotal) ? item.subtotal : null;
      const tax = typeof item.tax === 'number' && !isNaN(item.tax) ? item.tax : null;
      const lineItemsSummary = typeof item.line_items_summary === 'string' ? item.line_items_summary.trim() : '';
      const lineItems = Array.isArray(item.line_items)
        ? item.line_items
            .filter((li) => li && typeof li === 'object' && li.description)
            .map((li) => ({
              description: String(li.description).trim(),
              amount: typeof li.amount === 'number' && !isNaN(li.amount) ? li.amount : null,
              quantity: typeof li.quantity === 'number' && !isNaN(li.quantity) ? li.quantity : null,
              unit_price: typeof li.unit_price === 'number' && !isNaN(li.unit_price) ? li.unit_price : null,
              category_hint: li.category_hint ? String(li.category_hint).trim() : null,
            }))
        : [];

      // 7. Aggregate Review Reasons & Readiness Gate
      const reviewReasons = [];
      if (parsedAmount.amount_review_reason) reviewReasons.push(parsedAmount.amount_review_reason);
      if (parsedAmount.currency_review_reason) reviewReasons.push(parsedAmount.currency_review_reason);
      if (merchantReviewReason) reviewReasons.push(merchantReviewReason);
      if (parsedDate.date_review_reason) reviewReasons.push(parsedDate.date_review_reason);
      if (paymentReviewReason) reviewReasons.push(paymentReviewReason);
      if (categoryReviewReason) reviewReasons.push(categoryReviewReason);
      if (item.uncertainty_note) reviewReasons.push(item.uncertainty_note);

      // A transaction is ONLY ready if amount > 0, merchant is valid, date is confident, not unpaid, and no currency uncertainty
      const isComplete =
        parsedAmount.is_amount_confident &&
        hasValidMerchant &&
        parsedDate.is_date_confident &&
        Boolean(parsedDate.date) &&
        !parsedAmount.currency_review_reason &&
        !isUnpaid;

      return {
        amount: parsedAmount.amount,
        raw_amount: parsedAmount.raw_amount,
        currency: parsedAmount.currency,
        merchant,
        raw_merchant: rawMerchant,
        category,
        expense_date: parsedDate.date, // ISO date or '' (never silently defaulted to today)
        raw_date: parsedDate.raw_date, // Preserved exact raw text!
        date_status: parsedDate.date_status,
        notes,
        reference_id: referenceId,
        subtotal,
        tax,
        line_items_summary: lineItemsSummary,
        line_items: lineItems,
        document_type: docType,
        payment_status: itemPaymentStatus,
        confidence: isComplete ? 'high' : 'needs_review',
        is_ready: isComplete,
        is_date_confident: parsedDate.is_date_confident,
        date_review_reason: parsedDate.date_review_reason,
        amount_review_reason: parsedAmount.amount_review_reason,
        merchant_review_reason: merchantReviewReason,
        currency_review_reason: parsedAmount.currency_review_reason,
        payment_review_reason: paymentReviewReason,
        review_reasons: reviewReasons,
      };
    })
    .filter(Boolean);

  const isValidTransaction = rawParsed.is_valid_transaction !== false && normalizedTransactions.length > 0;
  const detectedType = docType || (normalizedTransactions.length > 1 ? 'statement_history' : 'single_receipt');

  const primaryTx = normalizedTransactions[0] || {
    amount: 0,
    raw_amount: '',
    currency: 'INR',
    merchant: '',
    raw_merchant: '',
    category: 'Miscellaneous',
    expense_date: '',
    raw_date: '',
    date_status: 'unreadable',
    notes: '',
    reference_id: '',
    subtotal: null,
    tax: null,
    line_items_summary: '',
    document_type: detectedType,
    payment_status: paymentStatus,
    confidence: 'needs_review',
    is_ready: false,
    is_date_confident: false,
    date_review_reason: 'Date unclear or not visible — please confirm',
    amount_review_reason: 'Amount not confidently detected',
    merchant_review_reason: 'Merchant name needs review',
    currency_review_reason: null,
    payment_review_reason: null,
    review_reasons: ['Date unclear or not visible — please confirm'],
  };

  return {
    is_valid_transaction: isValidTransaction,
    document_type: detectedType,
    payment_status: paymentStatus,
    detected_currency: docCurrency || primaryTx.currency || 'INR',
    type: detectedType,
    transactions: normalizedTransactions,
    transaction_count: normalizedTransactions.length,
    // Top-level aliases for backward compatibility:
    amount: primaryTx.amount,
    raw_amount: primaryTx.raw_amount,
    currency: primaryTx.currency,
    merchant: primaryTx.merchant,
    raw_merchant: primaryTx.raw_merchant,
    category: primaryTx.category,
    expense_date: primaryTx.expense_date,
    raw_date: primaryTx.raw_date,
    notes: primaryTx.notes,
    confidence: primaryTx.confidence,
    is_ready: primaryTx.is_ready,
    is_date_confident: primaryTx.is_date_confident,
    date_review_reason: primaryTx.date_review_reason,
    review_reasons: primaryTx.review_reasons,
    model_used: model,
  };
};

/**
 * Checks for potential duplicate transactions within the current scan batch or existing expenses.
 * Uses cautious comparison based on reference IDs, merchant, amount, and date proximity (up to 14 days)
 * to handle overlapping statement history screenshots.
 * Returns a descriptive warning string if a duplicate is suspected, or null otherwise.
 * Does not block or discard legitimate transactions.
 */
export const checkTransactionDuplicate = (item, allItems = [], existingExpenses = []) => {
  if (!item || item.amount === undefined || item.amount === null) return null;
  const numAmount = parseFloat(item.amount);
  if (isNaN(numAmount) || numAmount <= 0) return null;

  const cleanMerchant = (item.merchant || '').trim().toLowerCase();
  const dateStr = item.expense_date;

  // 1. Check duplicate reference ID (e.g. UTR / UPI Ref ID) within batch
  if (item.reference_id && item.reference_id.trim()) {
    const cleanRef = item.reference_id.trim();
    const matchingRefBatch = allItems.find(
      (other) => other.id !== item.id && other.reference_id && other.reference_id.trim() === cleanRef
    );
    if (matchingRefBatch) {
      return `Identical transaction reference (${cleanRef}) found in current scan session.`;
    }
  }

  if (!cleanMerchant) return null;

  const parseDateMs = (d) => {
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    return new Date(d).getTime();
  };
  const itemDateMs = parseDateMs(dateStr);

  // 2. Check within current batch items: same amount & merchant
  for (const other of allItems) {
    if (other.id === item.id) continue;
    const otherMerchant = (other.merchant || '').trim().toLowerCase();
    const otherAmt = parseFloat(other.amount);
    if (isNaN(otherAmt) || otherAmt <= 0) continue;

    const isSameAmount = Math.abs(otherAmt - numAmount) < 0.01;
    const isSameMerchant = otherMerchant === cleanMerchant;

    if (isSameAmount && isSameMerchant) {
      if (other.expense_date && dateStr && other.expense_date === dateStr) {
        return 'Possible duplicate: same amount, merchant, and date detected in this scan session.';
      }
      const otherDateMs = parseDateMs(other.expense_date);
      if (itemDateMs && otherDateMs) {
        const diffDays = Math.abs(itemDateMs - otherDateMs) / (1000 * 60 * 60 * 24);
        if (diffDays <= 14) {
          return `Possible duplicate: identical ₹${numAmount} at ${item.merchant} detected in this session on ${other.expense_date}.`;
        }
      } else {
        return `Possible duplicate: matches another ₹${numAmount} at ${item.merchant} in this scan session.`;
      }
    }
  }

  // 3. Check against existing saved expenses in DB: same amount & merchant
  for (const exp of existingExpenses) {
    const expMerchant = (exp.merchant || '').trim().toLowerCase();
    const expAmt = parseFloat(exp.amount);
    if (isNaN(expAmt) || expAmt <= 0) continue;

    const isSameAmount = Math.abs(expAmt - numAmount) < 0.01;
    const isSameMerchant = expMerchant === cleanMerchant;

    if (isSameAmount && isSameMerchant) {
      if (exp.expense_date && dateStr && exp.expense_date === dateStr) {
        return `Possible duplicate: matches an expense already saved on ${exp.expense_date}.`;
      }
      const expDateMs = parseDateMs(exp.expense_date);
      if (itemDateMs && expDateMs) {
        const diffDays = Math.abs(itemDateMs - expDateMs) / (1000 * 60 * 60 * 24);
        if (diffDays <= 14) {
          return `Possible duplicate: matches ₹${numAmount} at ${exp.merchant} already saved on ${exp.expense_date} (compare screenshots).`;
        }
      } else if (!dateStr) {
        return `Possible duplicate: matches ₹${numAmount} at ${exp.merchant} already saved on ${exp.expense_date}.`;
      }
    }
  }

  return null;
};

/**
 * Extracts structured expense information from any receipt, ticket, bill, or statement using Gemini Vision
 */
export const extractExpenseFromReceiptImage = async ({ imageBase64, mimeType = 'image/jpeg' }) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'replace_with_your_gemini_api_key') {
    throw new Error('Gemini API key is required to scan receipt screenshots.');
  }

  if (!imageBase64) {
    throw new Error('Image data is required.');
  }

  // Extract pure base64 payload
  const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');

  const ai = new GoogleGenAI({ apiKey });

  // Model priority: allow override via GEMINI_SCANNER_MODEL or default to fast reliable vision models
  const configuredModel = process.env.GEMINI_SCANNER_MODEL;
  const candidateModels = [
    ...(configuredModel ? [configuredModel] : []),
    'gemini-2.5-flash',
    'gemini-2.0-flash',
    'gemini-1.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3-flash-preview',
  ].filter((v, i, a) => a.indexOf(v) === i);

  const todayStr = new Date().toISOString().slice(0, 10);

  const prompt = `You are an advanced document-understanding and expense-extraction AI.
Your task is to accurately extract financial transactions from any receipt, bill, transport ticket, invoice, handwritten memo, digital payment screenshot, or transaction history.

GENERAL DOCUMENT UNDERSTANDING:
- Do NOT assume any specific merchant, language, layout, or country.
- Support documents in ANY language and ANY currency (INR, USD, EUR, GBP, JPY, CAD, AUD, CHF, AED, SGD, etc.).
- Support paper retail receipts, supermarket itemized chits, restaurant bills, boarding passes, train tickets, bus tickets, handwritten cash vouchers, utility bills, and payment app confirmations.

PAYMENT STATUS & DOCUMENT TYPE:
- Classify document_type as: "retail_receipt", "restaurant_bill", "transport_ticket", "invoice", "payment_confirmation", "statement_history", "handwritten_receipt", or "other".
- Identify payment_status as: "paid" (completed payment), "unpaid" (bill/invoice due), "pending", "estimate", or "unknown".

ACCURATE TOTALS VS SUPPORTING EVIDENCE:
- Extract the FINAL TOTAL AMOUNT actually charged or paid.
- Distinguish the final total from:
  * Line item prices
  * Subtotal (before taxes/discounts)
  * Tax / VAT / GST / service charge
  * Tip
  * Cash tendered or change returned
  * Account balances, credit limits, or loan balances
  * Order numbers, ticket numbers, phone numbers, or dates formatted like numbers
- If multiple items are listed under a single purchase (itemized receipt), treat this as ONE single transaction with the final bill total. Provide an itemized summary in "line_items_summary".
- If the document is a STATEMENT OR TRANSACTION HISTORY listing MULTIPLE separate payments or debits, extract EACH individual debit as a separate item in "transactions".

CURRENCY & DATES:
- Detect the actual currency symbol or ISO code (e.g. INR ₹, USD $, EUR €, GBP £, JPY ¥, etc.). Do NOT assume INR unless indicated.
- Extract the date EXACTLY as printed on the document in "raw_date" (e.g. "16 Oct", "12/04/2025", "Yesterday", "24.10.2026").
- If the year is not printed, do NOT hallucinate a year.

Output EXCLUSIVELY a JSON object matching this schema:
{
  "is_valid_transaction": boolean,
  "document_type": string,
  "payment_status": "paid" | "unpaid" | "pending" | "estimate" | "unknown",
  "detected_currency": string,
  "transactions": [
    {
      "amount": number,
      "raw_amount": string,
      "currency": string,
      "merchant": string,
      "raw_merchant": string,
      "category": string,
      "expense_date": string,
      "raw_date": string,
      "subtotal": number | null,
      "tax": number | null,
      "line_items_summary": string,
      "line_items": [
        {
          "description": string,
          "amount": number,
          "quantity": number | null,
          "unit_price": number | null,
          "category_hint": string | null
        }
      ],
      "notes": string,
      "reference_id": string,
      "confidence": "high" | "needs_review",
      "uncertainty_note": string | null
    }
  ]
}

CATEGORY CHOICES:
"Food & Dining", "Transportation", "Shopping", "Entertainment", "Healthcare", "Utilities", "Housing", "Personal Care", "Miscellaneous".`;

  let lastError = null;
  const startTime = Date.now();
  const MAX_TOTAL_TIMEOUT_MS = 18000; // Keep within frontend 20s timeout and Vercel limits

  for (const model of candidateModels) {
    const elapsed = Date.now() - startTime;
    const remainingTime = MAX_TOTAL_TIMEOUT_MS - elapsed;
    if (remainingTime < 4000) break; // Not enough time left for another attempt

    const perCallTimeout = Math.min(13000, remainingTime);

    try {
      const response = await callWithTimeout(
        ai.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                { text: prompt },
                {
                  inlineData: {
                    mimeType: mimeType || 'image/jpeg',
                    data: cleanBase64,
                  },
                },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
          },
        }),
        perCallTimeout,
        `Model ${model} timed out scanning image after ${perCallTimeout}ms`
      );

      const replyText = response.text?.trim();
      if (replyText) {
        // Resilient JSON extraction: grab JSON between ``` or outermost braces
        let cleanedJson = replyText;
        const codeBlockMatch = replyText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
        if (codeBlockMatch) {
          cleanedJson = codeBlockMatch[1].trim();
        } else {
          const firstBrace = replyText.indexOf('{');
          const lastBrace = replyText.lastIndexOf('}');
          if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
            cleanedJson = replyText.slice(firstBrace, lastBrace + 1).trim();
          }
        }

        let parsed;
        try {
          parsed = JSON.parse(cleanedJson);
        } catch (jsonErr) {
          console.warn(`JSON parse error from vision model ${model}:`, jsonErr.message);
          throw new Error('AI output was not valid JSON.');
        }

        return normalizeScannedTransactions(parsed, model, todayStr);
      }
    } catch (err) {
      lastError = err;
      console.warn(`Vision model ${model} failed or timed out:`, err.message?.slice(0, 100));
    }
  }

  throw lastError || new Error('Could not analyze the receipt image. Please enter details manually.');
};

export default {
  generateFinancialReport,
  chatWithFinancialAdvisor,
  extractExpenseFromReceiptImage,
  normalizeScannedTransactions,
  parseScannedDate,
  parseScannedAmount,
  checkTransactionDuplicate,
  isValidCalendarDate,
};
