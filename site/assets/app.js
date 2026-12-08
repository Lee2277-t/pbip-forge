(function () {
  'use strict';

  function escapeHtml(value) {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function highlightJson(code) {
    var source = code.textContent || '';
    var pattern = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\b\d+(?:\.\d+)?\b)|\b(true|false|null)\b/g;
    var out = '';
    var last = 0;
    var match;

    while ((match = pattern.exec(source)) !== null) {
      out += escapeHtml(source.slice(last, match.index));
      if (match[1]) {
        out += '<span class="' + (match[2] ? 'tok-key' : 'tok-str') + '">' + escapeHtml(match[1]) + '</span>';
        if (match[2]) out += escapeHtml(match[2]);
      } else if (match[3]) {
        out += '<span class="tok-num">' + escapeHtml(match[3]) + '</span>';
      } else if (match[4]) {
        out += '<span class="tok-bool">' + escapeHtml(match[4]) + '</span>';
      }
      last = pattern.lastIndex;
    }

    out += escapeHtml(source.slice(last));
    code.innerHTML = out;
  }

  document.querySelectorAll('code[data-lang="json"]').forEach(highlightJson);

  function fallbackCopy(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    var copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (error) {
      copied = false;
    }
    document.body.removeChild(area);
    return copied;
  }

  document.querySelectorAll('.copy').forEach(function (button) {
    button.addEventListener('click', function () {
      var text = button.getAttribute('data-copy') || '';
      var done = function (ok) {
        button.textContent = ok ? '已复制' : '请手动选择';
        button.classList.toggle('is-done', ok);
        window.setTimeout(function () {
          button.textContent = '复制命令';
          button.classList.remove('is-done');
        }, 1800);
      };

      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(function () {
          done(true);
        }).catch(function () {
          done(fallbackCopy(text));
        });
      } else {
        done(fallbackCopy(text));
      }
    });
  });
})();
