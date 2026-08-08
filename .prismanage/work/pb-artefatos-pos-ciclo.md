# Issue chore — Commitar artefatos de orquestração pós-ciclo

## Contexto

O dir principal ficou detached em `e0fd157` (antes dos merges #452/#453/#454) com
artefatos de orquestração staged e sem commit. Ciclos #445→#451 todos mergeados e
fechados; o material abaixo sobrou sem destino. Sem evacuar, `agent sync detach`
recusa o refresh (árvore suja) e o CLI global segue sem a feature do #452.

## Especificação — arquivos a commitar

1. `.prismanage/falhas.md` — duas levas:
   - staged: falhas dos ciclos #445/#447 (4 entradas: teste-contrato-rejeita-action-phase,
     testes-pre-existentes-falham-master-pos442, make-flaw-flag-fix-booleana,
     cheatsheet-hooks-sem-master-write-guard)
   - unstaged: 5 falhas do analista pós-merge do ciclo #398/PR #452
     (sync-done-cleanup-fragil-windows [P1], sync-done-worktree-nao-refresca-master [P2],
     gh-pr-merge-stderr-detached-ruido [surface], worktreestatus-walkup-vaza-entre-worktrees [P1],
     sync-done-rest-delete-falha-reporta-sucesso [P2])
2. `.prismanage/work/pb-master-write-guard.md` — playbook do ciclo #447
3. `.prismanage/work/pb-registry-hooks.md` — playbook do ciclo #445
4. `.prismanage/work/review-c1-445.md` — review c1 do ciclo #445
5. `.prismanage/work/review-c1-447.md` — review c1 do ciclo #447
6. `docs/melhorias/fases.proposta01.md` — proposta hooks↔phases (rascunho v2, revisão humana)
7. `docs/melhorias/milestone-fases.proposta02.md` — proposta milestone↔fases (rascunho v1, revisão humana)

## Critérios de aceite

- [ ] Os 7 arquivos commitados em branch `docs/issue-<N>` a partir de origin/master
- [ ] `git status` do dir principal limpo após evacuação (patches aplicados na worktree isolada)
- [ ] PR aberto com Closes #<N>
- [ ] Nenhum conteúdo alterado (arquivos idênticos aos staged no dir principal)

## Observação

As propostas são rascunhos para revisão humana — o commit as versiona, não as aprova.
Decisão de transformar em milestone/issues vem depois da revisão.

## Milestone

#23 — master-fixo/f1
