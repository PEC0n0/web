import '/assets/forest/landscape.js?v=20261105-painted';

const container = document.getElementById('recent-posts');
const dates = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeZone: 'Asia/Shanghai' });

async function loadPosts() {
  try {
    const response = await fetch('/api/blog/posts?limit=3', { signal: AbortSignal.timeout(6000) });
    if (!response.ok) return;
    const { posts } = await response.json();
    if (!Array.isArray(posts)) return;
    const entries = posts.slice(0, 3).filter(post => typeof post?.id === 'string' && typeof post.title === 'string');
    if (!entries.length) return;
    const list = document.createElement('ul');
    for (const post of entries) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = '/blog/?post=' + encodeURIComponent(post.id);
      const title = document.createElement('strong');
      title.textContent = post.title;
      link.append(title);
      const date = new Date(post.publishedAt || post.createdAt || '');
      if (Number.isFinite(date.getTime())) {
        const time = document.createElement('time');
        time.dateTime = date.toISOString();
        time.textContent = dates.format(date);
        link.append(time);
      }
      item.append(link);
      list.append(item);
    }
    container.replaceChildren(list);
  } catch { /* The blog entry still works when there are no posts or the feed is unavailable. */ }
}

loadPosts();
