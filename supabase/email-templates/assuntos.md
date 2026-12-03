# Templates de e-mail do Supabase Auth

Onde colar: painel do Supabase → **Authentication → Emails** (aba *Templates*).
Para cada template: cole o **Subject** abaixo e o conteúdo inteiro do `.html`
correspondente em **Message body**. Depois, **Save**.

| Template no painel | Arquivo | Subject |
|---|---|---|
| Confirm signup | `confirm-signup.html` | `Language Exchange — confirme seu e-mail / confirm your email / confirma tu correo` |
| Reset password | `reset-password.html` | `Language Exchange — redefinir senha / reset password / restablecer contraseña` |
| Magic link | `magic-link.html` | `Language Exchange — seu link de acesso / your sign-in link / tu enlace de acceso` |

## Idioma

O corpo escolhe o idioma por `{{ .Data.preferred_language }}` (o
`user_metadata` da conta):

- `en` → inglês, `es` → espanhol, qualquer outra coisa (inclusive vazio) → **português**.
- Contas novas: o site grava no cadastro (o idioma da tela).
- Contas antigas: a migration `20261210120000` copiou de `profiles.preferred_language`.
- Quando a pessoa troca o idioma no site, `savePreferredLanguage()` atualiza os dois.

## Assunto em um idioma só (opcional, testar antes)

Os assuntos acima são fixos e trilíngues de propósito: não confirmei se o
campo *Subject* do Supabase aceita condicionais. Se quiser testar, cole no
Subject do **Confirm signup** e mande um cadastro de teste para cada idioma:

```
{{ if eq .Data.preferred_language "en" }}Language Exchange — confirm your email{{ else if eq .Data.preferred_language "es" }}Language Exchange — confirma tu correo{{ else }}Language Exchange — confirme seu e-mail{{ end }}
```

Se o e-mail chegar com o texto `{{ if ...` cru no assunto, volte para o fixo.

## Templates que ficam como estão

*Invite user*, *Change email address* e *Reauthentication* não são usados pelo
site hoje (não existe convite, troca de e-mail nem reautenticação). Se um dia
forem, seguir o mesmo modelo.
