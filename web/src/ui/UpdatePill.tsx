// 左下角那条"新版本"提示（三个页面都有）：一直留到更新为止，点一下 = 重启更新 / 去下载
import { applyUpdate, useUpdate } from '../update.ts';
import { useT } from '../store.ts';

export function UpdatePill() {
  const u = useUpdate();
  const t = useT();
  if (!u) return null;
  const act = u.status === 'ready' ? t('重启更新', 'Restart') : t('去下载', 'Download');
  return (
    <button type="button" className="updpill" id="updPill" data-status={u.status} title={t('有新版本了', 'A new version is available')} onClick={() => applyUpdate()}>
      <i aria-hidden="true" />
      <span className="uv"><b>{t('新版本', 'Update')}</b> <em data-raw>{u.version}</em></span>
      <span className="ua">{act}</span>
    </button>
  );
}
