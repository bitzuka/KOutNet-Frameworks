#!/usr/bin/env node
// KoutNet Tasks aggregator: GitLab API + manual YAML/JSON -> tasks.json
// Usage: node fetch.mjs [config.json]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const cfgPath = resolve(process.argv[2] ?? 'config.json');
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
const {
  gitlabBaseUrl = 'https://gitlab.com',
  projects = [],
  token = process.env.GITLAB_TOKEN ?? '',
  output = 'tasks.json',
  manual = 'manual.json',
  manualUrl = ''
} = cfg;

const headers = token ? { 'PRIVATE-TOKEN': token } : {};

function labelVal(labels, prefix) {
  const l = labels.find((x) => x.toLowerCase().startsWith(prefix + ':'));
  return l ? l.slice(prefix.length + 1).trim() : '';
}

async function fetchJson(url) {
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(url + ' -> HTTP ' + r.status);
  return r.json();
}

async function loadManual() {
  try {
    let raw;
    const src = manualUrl || manual;
    if (manualUrl) {
      const r = await fetch(manualUrl);
      if (!r.ok) throw new Error('manualUrl HTTP ' + r.status);
      raw = await r.text();
    } else if (existsSync(manual)) {
      raw = readFileSync(manual, 'utf8');
    } else {
      return [];
    }
    if (/\.ya?ml$/i.test(src)) {
      const { load } = await import('js-yaml');
      return load(raw) ?? [];
    }
    return JSON.parse(raw);
  } catch (e) {
    console.warn('manual load failed: ' + e.message);
    return [];
  }
}

const SERVICE_LABEL = /^(role|cat|category|sub|difficulty|diff|status|milestone):/i;

function mapIssue(issue, project) {
  const labels = issue.labels ?? [];
  return {
    id: 'gl-' + issue.id,
    title: issue.title,
    description: (issue.description ?? '').slice(0, 500),
    status: issue.state === 'opened' ? (labelVal(labels, 'status') || 'open') : 'closed',
    difficulty: labelVal(labels, 'difficulty') || labelVal(labels, 'diff') || 'medium',
    labels: labels.filter((l) => !SERVICE_LABEL.test(l)),
    role: labelVal(labels, 'role') || 'developer',
    category: labelVal(labels, 'cat') || labelVal(labels, 'category') || '',
    subcategory: labelVal(labels, 'sub') || '',
    milestone: labelVal(labels, 'milestone') || issue.milestone?.title || '',
    url: issue.web_url,
    updatedAt: issue.updated_at,
    source: 'gitlab',
    project
  };
}

const manualTasks = (await loadManual()).map((t) => ({
  source: 'manual',
  labels: [],
  status: 'open',
  difficulty: 'medium',
  role: 'developer',
  updatedAt: new Date().toISOString(),
  ...t
}));

const tasks = [...manualTasks];
for (const p of projects) {
  const url = gitlabBaseUrl.replace(/\/$/, '') + '/api/v4/projects/' +
    encodeURIComponent(p) + '/issues?state=opened&per_page=100&order_by=updated_at';
  try {
    const issues = await fetchJson(url);
    for (const i of issues) tasks.push(mapIssue(i, p));
    console.log(p + ': ' + issues.length + ' issues');
  } catch (e) {
    console.error('project ' + p + ' failed: ' + e.message);
  }
}

tasks.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
const outPath = resolve(output);
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify({ updatedAt: new Date().toISOString(), tasks }, null, 2));
console.log('wrote ' + outPath + ' (' + tasks.length + ' tasks)');
