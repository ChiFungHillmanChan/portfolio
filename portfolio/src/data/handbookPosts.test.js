import handbook from './handbook';
import {
  allPosts, findPost, neighbours, postPath, fragmentUrl, paymentReference,
} from './handbookPosts';

describe('handbook post lookups', () => {
  test('allPosts lists the preface first, then every topic in book order', () => {
    const posts = allPosts(handbook);
    expect(posts).toHaveLength(81);
    expect(posts[0].slug).toBe('preface');
    expect(posts[0].part).toBe(0);
    expect(posts[1].slug).toBe('python-for-ai');
    expect(posts[1].part).toBe(1);
    expect(posts[1].number).toBe('1.1');
    expect(posts[1].zh.title).toBeTruthy();
    expect(posts[1].en.title).toBeTruthy();
  });

  test('findPost is case-insensitive and returns null for unknown slugs', () => {
    expect(findPost(handbook, 'FUNCTION-CALLING-AND-TOOL-USE').slug).toBe('function-calling-and-tool-use');
    expect(findPost(handbook, 'nope')).toBeNull();
    expect(findPost(handbook, '')).toBeNull();
    expect(findPost(handbook, undefined)).toBeNull();
  });

  test('neighbours returns the previous and next post, null at the ends', () => {
    const { previous, next } = neighbours(handbook, 'function-calling-and-tool-use');
    expect(previous.slug).toBe('reasoning-models-and-context-engineering');
    expect(next.slug).toBe('structured-outputs-and-validation');
    expect(neighbours(handbook, 'preface').previous).toBeNull();
    const posts = allPosts(handbook);
    expect(neighbours(handbook, posts[posts.length - 1].slug).next).toBeNull();
    expect(neighbours(handbook, 'nope')).toEqual({ previous: null, next: null });
  });

  test('postPath builds the zh and en addresses', () => {
    expect(postPath('ai-engineer', 'preface', 'en')).toBe('/handbook/ai-engineer/preface/en');
    expect(postPath('ai-engineer', 'preface', 'zh')).toBe('/handbook/ai-engineer/preface');
  });

  test('fragmentUrl points at the versioned content fragment', () => {
    const post = findPost(handbook, 'python-for-ai');
    expect(fragmentUrl(handbook, post, 'en')).toBe(
      `/handbook-content/ai-engineer/python-for-ai.en.html?v=${post.en.hash}`,
    );
    expect(fragmentUrl(handbook, post, 'zh')).toBe(
      `/handbook-content/ai-engineer/python-for-ai.zh.html?v=${post.zh.hash}`,
    );
  });

  test('paymentReference encodes the post number, the preface and the home page', () => {
    const topic = findPost(handbook, 'function-calling-and-tool-use');
    const [part, index] = topic.number.split('.');
    expect(paymentReference('ai-engineer', topic, 'en'))
      .toBe(`ai-engineer__t${part.padStart(2, '0')}-${index}__en`);
    expect(paymentReference('ai-engineer', findPost(handbook, 'python-for-ai'), 'zh'))
      .toBe('ai-engineer__t01-1__zh');
    expect(paymentReference('ai-engineer', findPost(handbook, 'preface'), 'zh'))
      .toBe('ai-engineer__t00-0__zh');
    expect(paymentReference('ai-engineer', null, 'zh')).toBe('ai-engineer__home__zh');
  });

  test('every reference matches the Worker pattern', () => {
    const pattern = /^[a-z0-9-]+__(t\d{2}-\d{1,2}|home)__(zh|en)$/;
    allPosts(handbook).forEach((post) => {
      ['zh', 'en'].forEach((lang) => {
        expect(paymentReference('ai-engineer', post, lang)).toMatch(pattern);
      });
    });
    expect(paymentReference('ai-engineer', null, 'en')).toMatch(pattern);
  });
});
