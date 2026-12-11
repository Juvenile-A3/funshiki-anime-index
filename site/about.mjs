import { escapeHtml as esc } from './domain.mjs';

const authorUrl = 'https://space.bilibili.com/412633250';
const email = 'eihei_anime_index@163.com';

function inlineText(value) {
  return esc(value)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]\n]+)\]\((https:\/\/[\w.-]+\/[\w./-]*)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}

function creditParagraph(value, name, url, avatar) {
  const portrait = avatar ? `<img src="./assets/credits/${avatar}.webp" alt="" width="28" height="28">` : '';
  const link = `<a class="credit-name" href="${url}" target="_blank" rel="noopener noreferrer">${portrait}${esc(name)}</a>`;
  return `<p>${esc(value).replace(esc(name), () => link)}</p>`;
}
function roadmapMarkup(value) {
  const items = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return `<ul class="roadmap-list">${items.map(item => item.startsWith('[x] ')
    ? `<li class="completed"><span class="sr-only">已完成：</span>${esc(item.slice(4))}</li>`
    : `<li>${esc(item)}</li>`).join('')}</ul>`;
}

export function aboutMarkup(copy, contributors) {
  const text = (key, tag = 'span', cls = '') => `<${tag} class="${cls}" data-copy="${key}">${esc(copy[key])}</${tag}>`;
  const link = (url, key) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text(key)}</a>`;
  const feedback = esc(copy.feedback_text)
    .replace('B站', `<a href="${authorUrl}" target="_blank" rel="noopener noreferrer">B站</a>`)
    .replace('邮箱', `邮箱 <a href="mailto:${email}">${email}</a>`);
  const timelineCredits = contributors.map(({name}) => {
    const mid = copy.timeline_author_mids?.[name];
    if (!/^[1-9]\d*$/.test(mid)) return esc(name);
    return `<a href="https://space.bilibili.com/${mid}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>`;
  }).join('、');
  return `<article class="page-wrap prose about-page">
    <div class="about-intro"><h1>关于本站</h1><p class="lead">${inlineText(copy.intro)}</p>
      ${text('intro_usage','p','lead')}
      <div class="about-links">
        <span>${link(authorUrl,'author_label')}${text('author_note')}</span>
        <span>偷梗邮箱： <a href="mailto:${email}">${email}</a></span>
      </div>
    </div>
    <section class="about-roadmap">${text('architecture_title','h2')}<div data-copy="architecture_intro">${roadmapMarkup(copy.architecture_intro || '')}</div></section>
    ${copy.releases?.length ? `<details class="about-release">
      <summary><h2>更新说明</h2></summary>
      ${copy.releases.map(release => `<section><h3>${esc(release.title)}</h3>
        <ul>${release.notes.map(note => `<li><strong>${esc(note.topic)}</strong>　${inlineText(note.text)}</li>`).join('')}</ul></section>`).join('')}
    </details>` : ''}
    <section>${text('feedback_title','h2')}<p>${feedback}</p>${text('feedback_corrections','p')}</section>
    <section class="about-credits">${text('thanks_title','h2')}
      <div class="credits">
        ${creditParagraph(copy.fan_text, copy.fan_name, 'https://space.bilibili.com/63231', 'fanshi')}
        ${creditParagraph(copy.recorders_text, copy.recorders_name, 'https://space.bilibili.com/281341996', 'recorders')}
        ${creditParagraph(copy.archive_text, copy.archive_name, 'https://space.bilibili.com/1463485213')}
        <p>${inlineText(copy.art_text)}</p>
        <p>${inlineText(copy.community_text)}</p>
        <p class="timeline-credits">${text('timelines_name')}：${timelineCredits}</p>
        <p>${inlineText(copy.development_text)}</p>
        ${creditParagraph(copy.metadata_text, 'Bangumi', 'https://bgm.tv/')}
      </div>
    </section>
    ${text('rights_text','p','about-note')}
  </article>`;
}
