import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 30000,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor: Attach JWT Bearer token
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

export const isAuthFailureError = (error) => {
  const status = error?.response?.status;
  return status === 401 || status === 403;
};

const clearStoredAuth = () => {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  delete api.defaults.headers.common['Authorization'];
};

// Single-flight refresh promise shared by the 401 interceptor and authService.refreshToken()
let refreshPromise = null;

export const refreshAccessToken = () => {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = api
    .post('/auth/refresh')
    .then((refreshResponse) => {
      const newToken = refreshResponse.data?.token;
      if (!newToken) {
        throw new Error('Refresh response missing access token');
      }

      localStorage.setItem('token', newToken);
      if (refreshResponse.data?.user) {
        localStorage.setItem('user', JSON.stringify(refreshResponse.data.user));
      }
      api.defaults.headers.common['Authorization'] = `Bearer ${newToken}`;

      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('auth:token-refreshed', {
            detail: { token: newToken, user: refreshResponse.data?.user || null },
          })
        );
      }

      return refreshResponse;
    })
    .catch((refreshErr) => {
      if (isAuthFailureError(refreshErr)) {
        clearStoredAuth();
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('auth:session-expired'));
        }
      }
      return Promise.reject(refreshErr);
    })
    .finally(() => {
      refreshPromise = null;
    });

  return refreshPromise;
};

// Response interceptor: Handle 401 with single-flight silent refresh
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    // Only intercept 401 errors on requests that have not been retried yet
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
      const url = originalRequest.url || '';

      // Skip refresh attempt on auth endpoints (login, register, refresh, logout)
      if (
        url.includes('/auth/login') ||
        url.includes('/auth/register') ||
        url.includes('/auth/refresh') ||
        url.includes('/auth/logout')
      ) {
        return Promise.reject(error);
      }

      originalRequest._retry = true;

      try {
        const refreshResponse = await refreshAccessToken();
        const newToken = refreshResponse.data.token;
        originalRequest.headers.Authorization = `Bearer ${newToken}`;
        return api(originalRequest);
      } catch (refreshErr) {
        if (isAuthFailureError(refreshErr) && typeof window !== 'undefined') {
          const currentPath = window.location.pathname;
          const isPublicPath =
            currentPath === '/login' ||
            currentPath === '/register' ||
            currentPath === '/' ||
            currentPath === '/welcome' ||
            currentPath === '/landing';

          if (!isPublicPath) {
            window.location.href = '/login';
          }
        }
        return Promise.reject(refreshErr);
      }
    }

    return Promise.reject(error);
  }
);

// API methods
export const authService = {
  login: (credentials) => api.post('/auth/login', credentials),
  register: (userData) => api.post('/auth/register', userData),
  refreshToken: () => refreshAccessToken(),
  logout: async () => {
    try {
      return await api.post('/auth/logout');
    } finally {
      clearStoredAuth();
    }
  },
  getMe: () => api.get('/auth/me'),
};

export const expenseService = {
  getExpenses: (params) => api.get('/expenses', { params }),
  getExpenseSummary: (month) => api.get('/expenses/summary', { params: { month } }),
  getExpenseById: (id) => api.get(`/expenses/${id}`),
  createExpense: (expenseData) => api.post('/expenses', expenseData),
  createBatchExpenses: (expenses) => api.post('/expenses/batch', { expenses }),
  updateExpense: (id, expenseData) => api.put(`/expenses/${id}`, expenseData),
  deleteExpense: (id) => api.delete(`/expenses/${id}`),
  splitExpense: (id, splits) => api.post(`/expenses/${id}/splits`, { splits }),
  revertExpenseSplit: (id) => api.delete(`/expenses/${id}/splits`),
  scanReceipt: (data) => api.post('/expenses/scan-receipt', data, { timeout: 20000 }),
};

export const insightService = {
  getInsights: () => api.get('/insights'),
  getInsightByMonth: (month) => api.get(`/insights/${month}`),
  generateInsight: (month) => api.post('/insights/generate', { month }),
  chatWithAdvisor: (data) => api.post('/insights/chat', data),
};

export const budgetService = {
  getBudget: () => api.get('/budget'),
  saveBudget: (budgetData) => api.post('/budget', budgetData),
};

export const adminService = {
  getStats: () => api.get('/admin/stats'),
  getUsers: () => api.get('/admin/users'),
  getUserExpenses: (userId) => api.get(`/admin/users/${userId}/expenses`),
  updateUserRole: (userId, role) => api.patch(`/admin/users/${userId}/role`, { role }),
  resetUserPassword: (userId, newPassword) => api.post(`/admin/users/${userId}/reset-password`, { newPassword }),
  deleteUser: (userId) => api.delete(`/admin/users/${userId}`),
};

export default api;
