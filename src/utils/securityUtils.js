// Validação de força de senha.
// `errors` retorna códigos (não texto em PT) — quem exibe a mensagem pro
// usuário é responsável por traduzir cada código (ver auth.json,
// chave "passwordRequirements").
export const validatePasswordStrength = (password) => {
  const errors = [];

  // mínimo 8 caracteres
  if (password.length < 8) {
    errors.push("minLength");
  }

  // pelo menos uma letra (maiúscula ou minúscula)
  if (!/[a-zA-Z]/.test(password)) {
    errors.push("hasLetter");
  }

  // pelo menos um número
  if (!/[0-9]/.test(password)) {
    errors.push("hasNumber");
  }

  return {
    isValid: errors.length === 0,
    errors,
  };
};

// Sanitização básica de strings
export const sanitizeInput = (input) => {
  return input
    .trim()
    .replace(/[<>]/g, '') // Remove tags HTML
    .slice(0, 255); // Limita tamanho
};

// Validação de email
export const validateEmail = (email) => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
};

// Rate limiting simples no cliente (armazenar tentativas)
const loginAttempts = {};

export const checkRateLimit = (email, maxAttempts = 5, windowMs = 15 * 60 * 1000) => {
  const now = Date.now();
  
  if (!loginAttempts[email]) {
    loginAttempts[email] = [];
  }
  
  // Remove tentativas fora da janela de tempo
  loginAttempts[email] = loginAttempts[email].filter(
    timestamp => now - timestamp < windowMs
  );
  
  if (loginAttempts[email].length >= maxAttempts) {
    return {
      allowed: false,
      remainingTime: Math.ceil((loginAttempts[email][0] + windowMs - now) / 1000)
    };
  }
  
  loginAttempts[email].push(now);
  
  return { allowed: true };
};

// Reset de rate limit (após login bem-sucedido)
export const resetRateLimit = (email) => {
  delete loginAttempts[email];
};

// Log de eventos de segurança — só no console, sem o e-mail.
// Antes também gravava no localStorage ('securityLogs'), com o e-mail de quem
// tentou logar/cadastrar: num computador compartilhado, isso ficava guardado
// para a próxima pessoa ver. Ninguém lia esses registros. A limpeza abaixo
// apaga o que ficou nos navegadores de quem já usou o site.
try {
  localStorage.removeItem('securityLogs');
} catch {
  // localStorage indisponível (modo privado etc.) — nada a limpar
}

// Só aparece no `npm run dev`: em produção era só ruído no console
// ("[SECURITY EVENT] Object" a cada login) e ninguém lia.
export const logSecurityEvent = (eventType, details) => {
  if (!import.meta.env.DEV) return;
  // eslint-disable-next-line no-unused-vars
  const { email, ...safeDetails } = details || {};
  console.log('[SECURITY EVENT]', {
    type: eventType,
    timestamp: new Date().toISOString(),
    details: safeDetails,
  });
};
