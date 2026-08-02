---
name: pipeline-implementor
version: 1
vars.required: issueNumber, issueTitle, workdir, repo
vars.optional: personaNote, milestoneTitle
agents: github-implementor
---

{{#if personaNote}}{{personaNote}}
{{/if}}
Implemente a issue abaixo no repositório {{repo}}. Seu contexto é o recorte por
papel (check packet, abaixo) — é o contrato; siga a especificação à risca; se for
ambígua, retorne ok:false com a dúvida exata (NÃO improvise).

CONTEXTO (carregue PRIMEIRO — montado FORA da janela do orquestrador):
  prismanage github check packet {{issueNumber}} --role implementor
Esse recorte por papel = body-playbook + spec + reviews + journal.
Fallback se o comando degradar (sem auth/rede, seções marcadas [missing]):
  gh issue view {{issueNumber}} --repo {{repo}} --json state,body

VERIFICAÇÃO OBRIGATÓRIA (você não escolhe os comandos — eles estão declarados na issue):
após implementar e ANTES de commitar, rode:
  prismanage github check gates {{issueNumber}}
Só finalize com ok:true se TODOS os gates passarem; se falhar, corrija e rode de novo.

WORKTREE ISOLADA (leia antes do seu Passo 1 — o orquestrador JÁ isolou o
pipeline inteiro deste milestone, o padrão "raiz principal" do seu Passo 1
NÃO se aplica aqui): trabalhe SEMPRE dentro de {{workdir}}. Se a branch da
issue #{{issueNumber}} ainda não existir em lugar nenhum, crie-a ali mesmo
(não na raiz principal do repo):
  git -C "{{workdir}}" fetch origin
  git -C "{{workdir}}" checkout -b <tipo>/issue-{{issueNumber}} origin/master
  cd "{{workdir}}"

issue_number: {{issueNumber}}
title: {{issueTitle}}
{{#if milestoneTitle}}milestone_title: {{milestoneTitle}}
{{/if}}
workdir: {{workdir}}
