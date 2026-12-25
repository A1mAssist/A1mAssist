import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import core from '@actions/core';
import github from '@actions/github';
import metrics from './source/app/metrics/index.mjs';
import setup from './source/app/metrics/setup.mjs';
import { svg } from './source/app/metrics/utils.mjs';

console.debug = core.debug;
const login = process.env.GITHUB_REPOSITORY_OWNER;
const api = github.getOctokit(process.env.GH_TOKEN);
api.rest.request = api.request;
const engine = await setup({ log: false });
const { conf } = engine;
conf.settings.optimize = ['css', 'xml'];
conf.settings.padding = '0, 8 + 11%';
conf.templates.classic.style += `
  g[transform] path:first-child { stroke: #1f2328; stroke-width: .12; stroke-opacity: .28; }
  @media (prefers-color-scheme: dark) {
    svg { color: #a1aab5; }
    h1, h2, h3 { color: #4493f8; }
    footer, .field.language.details small { color: #9198a1; }
  }`;

// GITHUB_TOKEN can read public star counts, not the list of stargazers.
conf.queries.base._repositories = `
  query BaseRepositories {
    user(login: "$login") {
      $type(first: $repositories $after $forks $affiliations $constraints, orderBy: {field: UPDATED_AT, direction: DESC}) {
        edges { cursor }
        nodes {
          name owner { login } isFork forkCount stargazerCount
          watchers { totalCount } releases { totalCount } licenseInfo { name spdxId }
          languages(first: 8) { edges { size node { color name } } }
        }
      }
    }
  }`;
async function graphql(query) {
  const result = await api.graphql(query);
  for (const repo of result.user?.repositories?.nodes ?? []) {
    repo.stargazers = { totalCount: repo.stargazerCount };
  }
  return result;
}

const plugins = { isocalendar: { enabled: true }, languages: { enabled: true } };
const cards = {
  overview: { 'config.timezone': process.env.TZ },
  calendar: { base: false, isocalendar: true, 'isocalendar.duration': 'full-year' },
  languages: {
    base: false, languages: true, 'languages.skipped': login,
    'languages.details': 'bytes-size, percentage', 'languages.threshold': '0.1%',
  },
};

try {
  for (const [name, q] of Object.entries(cards)) {
    const { rendered } = await metrics({ login, q }, { conf, graphql, rest: api.rest, plugins, die: true }, engine);
    assert.doesNotMatch(rendered, /\bNaN\b/, 'Missing data in ' + name);
    if (name === 'languages') assert(rendered.includes('languages-bar'), 'Empty language breakdown');
    await writeFile('/renders/' + name + '.svg', rendered);
  }
} finally {
  await svg.resize.browser?.close();
}
