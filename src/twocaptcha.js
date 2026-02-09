/**
 * Module tích hợp 2captcha API để giải CAPTCHA
 * API Documentation: https://2captcha.com/api-docs
 */

const API_BASE = 'https://api.2captcha.com';

/**
 * Tạo task giải reCAPTCHA v2
 * @param {string} apiKey - API key của 2captcha
 * @param {string} siteKey - Site key của reCAPTCHA
 * @param {string} pageUrl - URL của trang có CAPTCHA
 * @returns {Promise<number>} Task ID
 */
export const createRecaptchaV2Task = async (apiKey, siteKey, pageUrl) => {
  const response = await fetch(`${API_BASE}/createTask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientKey: apiKey,
      task: {
        type: 'RecaptchaV2TaskProxyless',
        websiteURL: pageUrl,
        websiteKey: siteKey
      }
    })
  });

  const data = await response.json();
  
  if (data.errorId !== 0) {
    throw new Error(`2captcha error: ${data.errorCode} - ${data.errorDescription || 'Unknown error'}`);
  }

  return data.taskId;
};

/**
 * Tạo task giải reCAPTCHA v3
 * @param {string} apiKey - API key của 2captcha
 * @param {string} siteKey - Site key của reCAPTCHA
 * @param {string} pageUrl - URL của trang có CAPTCHA
 * @param {string} action - Action của reCAPTCHA v3 (mặc định: 'verify')
 * @returns {Promise<number>} Task ID
 */
export const createRecaptchaV3Task = async (apiKey, siteKey, pageUrl, action = 'verify') => {
  const response = await fetch(`${API_BASE}/createTask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientKey: apiKey,
      task: {
        type: 'RecaptchaV3TaskProxyless',
        websiteURL: pageUrl,
        websiteKey: siteKey,
        pageAction: action
      }
    })
  });

  const data = await response.json();
  
  if (data.errorId !== 0) {
    throw new Error(`2captcha error: ${data.errorCode} - ${data.errorDescription || 'Unknown error'}`);
  }

  return data.taskId;
};

/**
 * Lấy kết quả giải CAPTCHA
 * @param {string} apiKey - API key của 2captcha
 * @param {number} taskId - Task ID từ createTask
 * @param {number} maxWaitMs - Thời gian tối đa chờ (mặc định: 120000ms = 2 phút)
 * @param {number} pollIntervalMs - Khoảng thời gian giữa các lần kiểm tra (mặc định: 5000ms = 5 giây)
 * @returns {Promise<Object>} Kết quả giải CAPTCHA
 */
export const getTaskResult = async (apiKey, taskId, maxWaitMs = 120000, pollIntervalMs = 5000) => {
  const startTime = Date.now();

  while (Date.now() - startTime < maxWaitMs) {
    const response = await fetch(`${API_BASE}/getTaskResult`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientKey: apiKey,
        taskId: taskId
      })
    });

    const data = await response.json();

    if (data.errorId !== 0) {
      throw new Error(`2captcha error: ${data.errorCode} - ${data.errorDescription || 'Unknown error'}`);
    }

    if (data.status === 'ready') {
      return {
        solution: data.solution,
        token: data.solution?.gRecaptchaResponse || data.solution?.token
      };
    }

    if (data.status === 'processing') {
      await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
      continue;
    }

    throw new Error(`Unexpected status: ${data.status}`);
  }

  throw new Error('Timeout: Không nhận được kết quả từ 2captcha trong thời gian cho phép');
};

/**
 * Giải reCAPTCHA v2 tự động
 * @param {string} apiKey - API key của 2captcha
 * @param {string} siteKey - Site key của reCAPTCHA
 * @param {string} pageUrl - URL của trang có CAPTCHA
 * @returns {Promise<string>} Token giải CAPTCHA
 */
export const solveRecaptchaV2 = async (apiKey, siteKey, pageUrl) => {
  const taskId = await createRecaptchaV2Task(apiKey, siteKey, pageUrl);
  const result = await getTaskResult(apiKey, taskId);
  return result.token;
};

/**
 * Giải reCAPTCHA v3 tự động
 * @param {string} apiKey - API key của 2captcha
 * @param {string} siteKey - Site key của reCAPTCHA
 * @param {string} pageUrl - URL của trang có CAPTCHA
 * @param {string} action - Action của reCAPTCHA v3
 * @returns {Promise<string>} Token giải CAPTCHA
 */
export const solveRecaptchaV3 = async (apiKey, siteKey, pageUrl, action = 'verify') => {
  const taskId = await createRecaptchaV3Task(apiKey, siteKey, pageUrl, action);
  const result = await getTaskResult(apiKey, taskId);
  return result.token;
};

/**
 * Kiểm tra số dư tài khoản 2captcha
 * @param {string} apiKey - API key của 2captcha
 * @returns {Promise<number>} Số dư
 */
export const getBalance = async (apiKey) => {
  const response = await fetch(`${API_BASE}/getBalance`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientKey: apiKey
    })
  });

  const data = await response.json();
  
  if (data.errorId !== 0) {
    throw new Error(`2captcha error: ${data.errorCode} - ${data.errorDescription || 'Unknown error'}`);
  }

  return data.balance;
};
