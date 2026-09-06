// Em dev, o Vite faz proxy de /api para o backend local (ver vite.config.js).
// Em produção no Firebase Hosting não existe esse proxy — o Hosting só serve arquivos
// estáticos, não roda o Express — então a URL completa do backend precisa ser embutida
// no build via VITE_API_BASE_URL (ex: https://izicripto-api-xxx.southamerica-east1.run.app).
const BASE = (import.meta.env.VITE_API_BASE_URL || '') + '/api';

function getToken() {
  return localStorage.getItem('izicripto_token');
}

async function req(path, options = {}) {
  const token = getToken();
  const res = await fetch(BASE + path, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...options,
  });
  if (res.status === 204) return null;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error(body?.error || `${path} -> ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

export const api = {
  // Auth
  register: (data) => req('/auth/register', { method: 'POST', body: JSON.stringify(data) }),
  login: (data) => req('/auth/login', { method: 'POST', body: JSON.stringify(data) }),
  me: () => req('/auth/me'),
  refreshToken: () => req('/auth/refresh-token', { method: 'POST' }),
  forgotPassword: (email) => req('/auth/forgot', { method: 'POST', body: JSON.stringify({ email }) }),
  resetPassword: (token, password) => req('/auth/reset', { method: 'POST', body: JSON.stringify({ token, password }) }),

  // Courses
  listCourses: () => req('/courses'),
  getCourse: (id) => req(`/courses/${encodeURIComponent(id)}`),
  createCourse: (data) => req('/courses', { method: 'POST', body: JSON.stringify(data) }),
  updateCourse: (id, data) => req(`/courses/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCourse: (id) => req(`/courses/${id}`, { method: 'DELETE' }),

  addModule: (courseId, title) => req(`/courses/${courseId}/modules`, { method: 'POST', body: JSON.stringify({ title }) }),
  updateModule: (courseId, moduleId, title) => req(`/courses/${courseId}/modules/${moduleId}`, { method: 'PUT', body: JSON.stringify({ title }) }),
  deleteModule: (courseId, moduleId) => req(`/courses/${courseId}/modules/${moduleId}`, { method: 'DELETE' }),

  addLesson: (courseId, moduleId, data) => req(`/courses/${courseId}/modules/${moduleId}/lessons`, { method: 'POST', body: JSON.stringify(data) }),
  updateLesson: (courseId, moduleId, lessonId, data) => req(`/courses/${courseId}/modules/${moduleId}/lessons/${lessonId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteLesson: (courseId, moduleId, lessonId) => req(`/courses/${courseId}/modules/${moduleId}/lessons/${lessonId}`, { method: 'DELETE' }),

  // Progress
  getProgress: () => req('/progress'),
  markComplete: (lessonId) => req(`/progress/${lessonId}`, { method: 'POST' }),
  markIncomplete: (lessonId) => req(`/progress/${lessonId}`, { method: 'DELETE' }),

  // Jornada (progresso agregado, próxima aula, sequência de dias)
  getJourney: () => req('/journey'),

  // Billing
  billingStatus: () => req('/billing/status'),
  checkout: (period = 'monthly') => req('/billing/checkout', { method: 'POST', body: JSON.stringify({ period }) }),

  // Pix via AbacatePay (QR transparente). Após PAID, chamar refreshToken()
  // (o JWT antigo ainda diria plan:free e o Pro não destravaria).
  pixCreate: (period = 'monthly') => req('/billing/pix', { method: 'POST', body: JSON.stringify({ period }) }),
  pixStatus: (id) => req(`/billing/pix/${encodeURIComponent(id)}`),
  pixSimulate: (id) => req(`/billing/pix/${encodeURIComponent(id)}/simulate`, { method: 'POST' }),
  pixHistory: () => req('/billing/pix/history'),

  // Comunidade
  joinWaitlist: (email, channel) => req('/community/waitlist', { method: 'POST', body: JSON.stringify({ email, channel }) }),
  communityStats: () => req('/community/stats'),
};

export const tokenStorage = {
  get: getToken,
  set: (token) => localStorage.setItem('izicripto_token', token),
  clear: () => localStorage.removeItem('izicripto_token'),
};
