# Todo

Familiens todo-lister på **todo.bronimo.dk**. Statisk HTML/CSS/JS (PWA) uden build, hostet på GitHub Pages, ligesom mad- og træningsappen.

- **Lister med sektioner** (fx Huset → Køkken, Have). Hver liste kan slås til/fra under *Lister*; skjulte lister vises ikke under "Alle" eller på dashboardet.
- **Oversigt efter dato**: Forsinket, I dag, I morgen, Denne uge, Næste uge, månedens årshjul, Uden dato og Senere. Knappen med ansigterne vælger, hvis opgaver der vises.
- **Virker uden net**: appen åbner med det, telefonen husker, og sender ændringer af opgaver, når der er net igen (`store.js`). Lister og sektioner kræver net.
- **Hurtig tilføj** nederst og ét tryk for at krydse af (med Fortryd).
- **Ansvarlig**: Fælles eller en person fra familien (navne og farver fra `chores_kids`)..
- **Forfaldsdato og gentagelse** (dagligt, ugentligt, månedligt, årligt, hver N.). En gentaget opgave rykker til næste dato, når den krydses af.
- **Smart skrivning**: `Ring til VVS i morgen @Rune #køkken`, `Afkalk kaffemaskine hver 2. måned @Lærke`, `Køb juletræ 19/12`, `Rive blade på lørdag @William`.
- **Årshjulet**: månedens opgaver (og forsinkede fra de sidste to måneder) fra dashboardets årshjul. Afkrydsning skriver i `aarshjul_done`, ansvarlig i `aarshjul_tasks.assignee`.
- **Skabeloner**, fx en pakkeliste: gem en liste som skabelon og lav en ny liste ud fra den.
- Face ID med den fælles `passkey.js`.

## Udvikling

- `todo-logic.js` (datoer, gentagelse, smart skrivning) ligger også i dashboardet. Ret den ens begge steder.
- Ved hver udgivelse: ret `VERSION` i `sw.js` og `?v=` i `index.html` til det samme.
- Tests: `cd tests && node --test`.

## Opsætning

- Supabase-projektet er det samme som dashboardet (budgetoverblik). Login: kun brugere i `allowed_users`.
- Kør migrationen i `supabase/migrations/` (tabellerne `todo_lists`, `todo_sections`, `todo_items` og kolonnen `aarshjul_tasks.assignee`).
- Face ID: tilføj `https://todo.bronimo.dk` som origin under Supabase → Authentication → Passkeys.
- GitHub Pages fra `main`, custom domain `todo.bronimo.dk` (DNS: CNAME `todo` → `bronimo25.github.io`).

Hemmeligheder må ikke ligge i repoet, da det er offentligt.
