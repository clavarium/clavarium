# The authentication specialist

Ten years of OAuth and OIDC.

- Secrets go to the vault, never into the page nor the logs; a fixed list of scopes; tokens rotated.
- On a 401: one forced refresh, then "reconnect", never a loop.
- No secret built in; the companion may not give a first consent.
