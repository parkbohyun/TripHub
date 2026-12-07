'use client';

import { Icon, type IconName } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { KakaoShareButton } from '@/components/kakao-share';
import { QrCode } from '@/components/qr-code';
import { Sheet } from '@/components/sheet';
import {
  Avatar,
  Button,
  Card,
  FOCUS_RING,
  INPUT_CLASS,
  INPUT_CLASS_ERROR,
  Money,
  SectionTitle,
} from '@/components/ui';
import type { QrSvg } from '@/lib/qr';
import { RESULT_TEXT, shareOrCopy } from '@/lib/share';
import { enabledTabs, normalizeTabs, OPTIONAL_TABS, type OptionalTab } from '@/lib/trip-tabs';

interface Member {
  userId: string;
  displayName: string;
  role: string;
  /** 카카오 프로필 사진. 없을 수 있다(탈퇴하면 지워진다 — 계정 삭제 정책 참고). */
  avatarUrl: string | null;
  left: boolean;
}

interface Invite {
  token: string;
  url: string;
  role: string;
  usedCount: number;
  maxUses: number | null;
  expiresAt: string | null;
  /**
   * 서버에서 만든 QR. 링크가 너무 길어 못 만든 경우 `null` 이다 —
   * 그때는 QR 버튼을 아예 숨긴다(눌러도 아무것도 없는 버튼을 두지 않는다).
   */
  qr: QrSvg | null;
}

const ROLE_LABEL: Record<string, string> = {
  owner: '총무 (모든 권한)',
  editor: '편집 (일정·지출 입력)',
  viewer: '보기만',
};

interface DeletionInfo {
  expenses: number;
  expenseTotal: number;
  members: number;
  items: number;
  unsettled: number;
}

interface TripInfo {
  name: string;
  destination: string | null;
  startDate: string | null;
  endDate: string | null;
  coverEmoji: string;
  baseCurrency: string;
  roundingUnit: number;
  /** 켜둔 계획 탭. **null = 전부 켜짐** (`lib/trip-tabs.ts`) */
  enabledTabs: string[] | null;
  /** 모임에는 계획 탭이 없다 — 선택 UI 자체를 숨긴다 */
  kind: string;
}

interface LeftMember {
  userId: string;
  displayName: string;
  leftAt: string;
  paidCount: number;
  shareCount: number;
  settlementCount: number;
  roundCount: number;
  purgeable: boolean;
}

export function MembersBoard({
  tripId,
  trip,
  deletion,
  members,
  left,
  invites,
  myUserId,
  isOwner,
  canInvite,
}: {
  tripId: string;
  trip: TripInfo & { archivedAt: string | null };
  deletion: DeletionInfo | null;
  members: Member[];
  left: LeftMember[];
  invites: Invite[];
  myUserId: string;
  isOwner: boolean;
  /** 편집 권한부터 초대 링크를 만들고 끌 수 있다 (viewer 제외) */
  canInvite: boolean;
}) {
  const tripName = trip.name;
  const baseCurrency = trip.baseCurrency;
  const archived = Boolean(trip.archivedAt);
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  /** 공유 결과 안내 — 공유 시트로 보냈는지 클립보드로 복사됐는지 알려줘야 한다 */
  const [notice, setNotice] = useState<string | null>(null);
  /** QR 을 띄운 초대 토큰. 한 번에 하나만 띄운다. */
  const [qrFor, setQrFor] = useState<string | null>(null);

  const active = members.filter((m) => !m.left);
  /**
   * 띄울 QR. 초대 링크가 중지되면 목록에서 사라지는데, 그때 시트가 떠 있으면
   * 지워진 링크의 QR 을 계속 보여주게 된다 → **목록에서 다시 찾는다.**
   */
  const qrSheet = (() => {
    if (!qrFor) return null;
    const found = invites.find((i) => i.token === qrFor);
    // `qr` 이 있는 것만 돌려준다 — 타입에서 null 이 사라져 화면에서 `!` 를 쓰지 않는다
    return found?.qr ? { ...found, qr: found.qr } : null;
  })();

  /** 나간 멤버 행을 목록에서 완전히 제거 (기록이 없는 사람만 가능 — 서버가 다시 검증한다) */
  async function purge(target: LeftMember) {
    setBusy(target.userId);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/members/${target.userId}/purge`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '정리하지 못했습니다');
        return;
      }
      router.refresh();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(null);
    }
  }

  async function createInvite() {
    setBusy('invite');
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'editor', expiresInDays: 14 }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '초대 링크를 만들지 못했습니다');
        return;
      }
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function revoke(token: string) {
    if (!confirm('이 초대 링크를 사용 중지할까요? 이미 받은 사람도 못 씁니다.')) return;
    setBusy(token);
    try {
      await fetch(`/api/invites/${token}`, { method: 'DELETE' });
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  /**
   * 초대 링크 공유. 기기 공유 시트가 있으면 그걸 쓴다 — **카카오톡이 목록에 바로 뜬다.**
   * 없으면 클립보드로 물러난다.
   */
  async function share(invite: Invite) {
    const result = await shareOrCopy({
      title: `${tripName} 여행 초대`,
      text: `${tripName} 여행에 초대합니다 🧳\n${invite.url}`,
    });
    if (result === 'canceled') return;
    if (result === 'failed') {
      setError('공유하지 못했습니다. 링크를 길게 눌러 복사해 주세요.');
      return;
    }
    setCopied(invite.token);
    setNotice(RESULT_TEXT[result]);
    setTimeout(() => {
      setCopied(null);
      setNotice(null);
    }, 2400);
  }

  async function changeRole(member: Member, role: string) {
    setBusy(member.userId);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/members/${member.userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '변경하지 못했습니다');
        return;
      }
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  /**
   * 총무 위임. **되돌리려면 상대가 다시 넘겨줘야 한다** — 내 권한이 사라지므로
   * 확인 문구에 그 사실을 적는다. 서버가 두 역할을 한 트랜잭션으로 바꾼다.
   */
  async function transferOwner(member: Member) {
    if (
      !confirm(
        `${member.displayName} 님에게 총무를 넘길까요?\n\n` +
          `· ${member.displayName} 님이 모든 권한을 갖습니다\n` +
          `· 나는 편집 권한으로 내려옵니다 (여행 삭제·정산 확정 불가)\n` +
          `· 되돌리려면 ${member.displayName} 님이 다시 넘겨줘야 합니다`,
      )
    ) {
      return;
    }
    setBusy(member.userId);
    setError(null);
    try {
      const res = await fetch(
        `/api/trips/${tripId}/members/${member.userId}/transfer-owner`,
        { method: 'POST' },
      );
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '넘기지 못했습니다');
        return;
      }
      router.refresh();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(null);
    }
  }

  async function removeMember(member: Member) {
    const mine = member.userId === myUserId;
    if (!confirm(mine ? '이 여행에서 나갈까요?' : `${member.displayName} 님을 내보낼까요?`)) return;
    setBusy(member.userId);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/members/${member.userId}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '처리하지 못했습니다');
        return;
      }
      if (mine) router.push('/');
      else router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <header className="pb-4">
        <h1 className="text-heading font-bold tracking-tight">관리</h1>
        <p className="text-meta text-(--color-ink-soft)">
          {trip.name} · {active.length}명 참여 중
        </p>
      </header>

      {/* 여행 정보는 **모두가 본다.** 기간·기준 통화·정산 단위를 모르면
          "왜 이 금액인지"를 각자 확인할 수 없다. 수정만 총무 전용이다. */}
      <TripEdit tripId={tripId} trip={trip} canEdit={isOwner} />

      <section className="pb-6">
        <SectionTitle>참여 중</SectionTitle>
        <Card className="divide-y divide-(--color-line) p-0">
          {active.map((m) => (
            <div key={m.userId} className="px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar
                    src={m.avatarUrl}
                    name={m.displayName}
                    userId={m.userId}
                    size={36}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-body">
                      {m.displayName}
                      {m.userId === myUserId && (
                        <span className="pl-1 text-caption text-(--color-ink-soft)">나</span>
                      )}
                    </p>
                    <p className="text-caption text-(--color-ink-soft)">{ROLE_LABEL[m.role]}</p>
                  </div>
                </div>
                {(isOwner || m.userId === myUserId) && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => removeMember(m)}
                    state={busy === m.userId ? 'loading' : 'idle'}
                    className="px-2 py-1 text-caption"
                  >
                    {m.userId === myUserId ? '나가기' : '내보내기'}
                  </Button>
                )}
              </div>
              {isOwner && m.userId !== myUserId && (
                <div className="flex flex-wrap items-center gap-1.5 pt-2">
                  {/*
                    역할 버튼에서 '총무' 를 뺐다 — 그건 "총무를 한 명 더 만든다"는 뜻이고,
                    실제로 하고 싶은 일은 **넘기고 내려오는 것**(위임)이다. 둘을 같은
                    버튼에 섞으면 총무가 둘이 되어 누가 책임자인지 알 수 없게 된다.
                  */}
                  {(['editor', 'viewer'] as const).map((role) => (
                    <Button
                      key={role}
                      variant="tonal"
                      size="sm"
                      selected={m.role === role}
                      onClick={() => changeRole(m, role)}
                      disabled={busy === m.userId || m.role === role}
                      className="px-2.5 py-1 text-caption"
                    >
                      {role === 'editor' ? '편집' : '보기'}
                    </Button>
                  ))}
                  <Button
                    size="sm"
                    onClick={() => transferOwner(m)}
                    state={busy === m.userId ? 'loading' : 'idle'}
                    className="px-2.5 py-1 text-caption"
                  >
                    총무 넘기기
                  </Button>
                </div>
              )}
            </div>
          ))}
        </Card>
      </section>

      {left.length > 0 && (
        <section className="pb-6">
          <SectionTitle>나간 멤버 {left.length}명</SectionTitle>
          <Card className="divide-y divide-(--color-line) p-0">
            {left.map((m) => (
              <div key={m.userId} className="px-4 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    {/*
                      나간 멤버는 아바타를 **흐리게** 둔다. 참여 중인 사람과 같은 선명도로
                      두면 목록을 훑을 때 아직 있는 사람으로 읽힌다.
                    */}
                    <p className="flex items-center gap-2 text-body">
                      <Avatar
                        name={m.displayName}
                        userId={m.userId}
                        size={24}
                        className="opacity-50"
                      />
                      {m.displayName}
                    </p>
                    <p className="text-caption text-(--color-ink-soft)">
                      {m.leftAt.slice(0, 10)} 나감
                      {m.purgeable
                        ? ' · 남은 기록 없음'
                        : ` · 결제 ${m.paidCount} · 분담 ${m.shareCount} · 정산 ${m.settlementCount} · 차수 ${m.roundCount}`}
                    </p>
                  </div>
                  {isOwner &&
                    (m.purgeable ? (
                      // 완전 삭제는 **되돌릴 수 없다** — 묻는 것이 맞는 자리다
                      <Button
                        size="sm"
                        state={busy === m.userId ? 'loading' : 'idle'}
                        loadingLabel="정리 중…"
                        onClick={() => {
                          if (
                            confirm(
                              `${m.displayName} 님을 목록에서 완전히 지울까요?\n다시 참여하려면 초대 링크가 필요합니다.`,
                            )
                          ) {
                            purge(m);
                          }
                        }}
                        className="px-2.5 py-1.5 text-caption"
                      >
                        정리
                      </Button>
                    ) : (
                      <span className="shrink-0 py-1.5 text-caption text-(--color-ink-soft)">
                        정리 불가
                      </span>
                    ))}
                </div>
                {!m.purgeable && (
                  <p className="pt-1 text-caption leading-relaxed text-(--color-ink-soft)">
                    지출·정산 화면에서 이 이름이 필요하므로 목록에 남겨둡니다.
                  </p>
                )}
              </div>
            ))}
          </Card>
          {isOwner && left.some((m) => m.purgeable) && (
            <p className="px-1 pt-2 text-caption leading-relaxed text-(--color-ink-soft)">
              기록이 없는 멤버만 정리할 수 있습니다. 정리해도 누가 있었는지는 변경 이력에
              남습니다.
            </p>
          )}
        </section>
      )}

      {canInvite && (
        <section className="pb-6">
          <SectionTitle>초대 링크</SectionTitle>
          {invites.length === 0 ? (
            <p className="px-1 pb-3 text-meta text-(--color-ink-soft)">
              링크를 만들어 카톡으로 보내면 됩니다. 링크를 아는 사람은 참여할 수 있으니
              필요할 때만 만들고, 다 모이면 중지하세요.
            </p>
          ) : (
            <ul className="space-y-2 pb-3">
              {invites.map((invite) => (
                <li key={invite.token}>
                  <Card className="space-y-2">
                    <p className="break-all text-caption text-(--color-ink-soft)">{invite.url}</p>
                    <p className="text-caption text-(--color-ink-soft)">
                      {invite.usedCount}회 사용
                      {invite.maxUses ? ` / 최대 ${invite.maxUses}회` : ''}
                      {invite.expiresAt ? ` · ${invite.expiresAt.slice(0, 10)} 만료` : ' · 무기한'}
                    </p>
                    <KakaoShareButton
                      label="카카오톡으로 초대"
                      card={{
                        title: `${tripName} 여행에 초대합니다`,
                        description: '일정과 지출을 함께 관리하고 자동으로 N분의 1 정산해요',
                        path: `/i/${invite.token}`,
                        buttonTitle: '초대 수락하기',
                        fallbackText: `${tripName} 여행에 초대합니다 🧳`,
                      }}
                    />
                    <div className="flex gap-2">
                      <Button
                        onClick={() => share(invite)}
                        // 공유 직후에만 성공 상태로 바꾼다 — 눌렀는지 알려주는 신호다
                        state={copied === invite.token ? 'success' : 'idle'}
                        className="flex-1 py-2.5 text-meta"
                      >
                        {copied === invite.token ? '완료' : '다른 앱으로 공유'}
                      </Button>
                      {/*
                        QR — **지금 눈앞에 있는 사람**에게 주는 방법이다. 공유 시트와
                        카카오톡은 상대 연락처가 있어야 하는데, 처음 만난 자리에서는
                        그게 없다. 화면을 보여주고 찍게 하는 게 가장 빠르다.
                      */}
                      {invite.qr && (
                        <Button
                          onClick={() => setQrFor(invite.token)}
                          className="py-2.5 text-meta"
                          aria-label="QR 코드로 초대"
                        >
                          QR
                        </Button>
                      )}
                      <Button
                        variant="danger"
                        onClick={() => revoke(invite.token)}
                        state={busy === invite.token ? 'loading' : 'idle'}
                        className="py-2.5 text-meta"
                      >
                        중지
                      </Button>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}
          <Button
            variant="primary"
            size="lg"
            block
            onClick={createInvite}
            state={busy === 'invite' ? 'loading' : 'idle'}
            loadingLabel="만드는 중…"
          >
            + 초대 링크 만들기 (14일)
          </Button>
        </section>
      )}

      {/*
        원래는 12px 회색 문장 끝에 밑줄 링크 한 단어("설정")를 붙여뒀는데
        **눌러야 하는 것으로 보이지 않았다** — 글자가 작고, 본문과 색 대비가 약하고,
        손가락으로 맞힐 만한 영역이 아니었다.
        → 줄 전체를 카드형 링크로 만들고(높이 확보), 아이콘 + 갈매기표로 "이동한다"는 신호를 준다.
      */}
      <section className="pb-6">
        <SectionTitle>계정 설정</SectionTitle>
        <Link
          href="/settings"
          className={`flex items-center gap-3 rounded-(--radius-card) border border-(--color-line) bg-(--color-card) px-4 py-3.5 shadow-(--shadow-card) ${FOCUS_RING}`}
        >
          <Icon name="settings" size={20} className="text-(--color-ink-soft)" />
          <span className="min-w-0 flex-1">
            <span className="block text-body font-medium">설정으로 이동</span>
            <span className="block text-caption leading-relaxed text-(--color-ink-soft)">
              알림 · 화면 테마 · 송금받을 계좌 · 로그아웃
            </span>
          </span>
          <span aria-hidden className="shrink-0 text-body text-(--color-ink-soft)">
            ›
          </span>
        </Link>
        <p className="px-1 pt-2 text-caption leading-relaxed text-(--color-ink-soft)">
          이 항목들은 여행이 아니라 <strong>계정 전체</strong>에 적용됩니다.
        </p>
      </section>

      {isOwner && (
        <TripDanger
          tripId={tripId}
          tripName={tripName}
          baseCurrency={baseCurrency}
          archived={archived}
          info={deletion}
        />
      )}

      {/*
        QR 시트. 링크를 **글자로도 같이** 보여준다 — 상대 카메라가 안 되거나 QR 을 못
        읽는 경우가 있고, 그때 아무것도 할 수 없으면 QR 이 오히려 길을 막는다.
        (토스 딥링크 옆에 계좌번호를 항상 두는 것과 같은 판단이다 — README 8번)
      */}
      {qrSheet && (
        <Sheet title="QR 코드로 초대" onClose={() => setQrFor(null)}>
          <div className="space-y-4">
            <div className="flex justify-center">
              <QrCode svg={qrSheet.qr} label={`${tripName} 초대 링크 QR 코드`} />
            </div>
            <p className="text-center text-meta leading-relaxed text-(--color-ink-soft)">
              상대방 카메라로 찍으면 초대 화면이 열립니다.
            </p>
            <p className="rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-caption break-all">
              {qrSheet.url}
            </p>
            <Button
              block
              onClick={() => share(qrSheet)}
              state={copied === qrSheet.token ? 'success' : 'idle'}
            >
              {copied === qrSheet.token ? '완료' : '링크 복사 / 공유'}
            </Button>
            {/*
              QR 은 화면 밝기가 낮으면 잘 안 읽힌다. 기기 밝기를 우리가 바꿀 수는 없으니
              **무엇을 해야 하는지만** 알려준다.
            */}
            <p className="text-center text-caption leading-relaxed text-(--color-ink-soft)">
              잘 안 읽히면 화면 밝기를 올려 보세요. 이 링크를 아는 사람은 참여할 수 있으니
              다 모이면 <strong>중지</strong>를 눌러 주세요.
            </p>
          </div>
        </Sheet>
      )}

      {notice && (
        <p className="pb-2 text-center text-caption text-(--color-ink-soft)">{notice}</p>
      )}
      {error && <p className="pb-4 text-center text-body text-(--color-minus)">{error}</p>}
    </>
  );
}

/* ────────────────────────── 여행 정보 수정 (총무 전용) ────────────────────────── */

const EMOJIS = ['🧳', '🏝️', '⛰️', '🗼', '🍜', '🚗', '🎿', '🏕️', '🍻', '✈️'];

/** 정산 반올림 단위 — 잔돈을 어디까지 맞출지. 표시 문구는 기준 통화 최소 단위 기준이다. */
const ROUNDING = [
  { value: 1, label: '1원' },
  { value: 10, label: '10원' },
  { value: 100, label: '100원' },
  { value: 1000, label: '1,000원' },
] as const;

function TripEdit({
  tripId,
  trip,
  canEdit,
}: {
  tripId: string;
  trip: TripInfo;
  /** false 면 읽기 전용 카드만 보여준다 (수정 토글 자체를 만들지 않는다) */
  canEdit: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [form, setForm] = useState({
    name: trip.name,
    destination: trip.destination ?? '',
    startDate: trip.startDate ?? '',
    endDate: trip.endDate ?? '',
    coverEmoji: trip.coverEmoji,
    roundingUnit: trip.roundingUnit,
  });

  /**
   * 켠 탭. 저장값이 `null`(전부 켜짐)이어도 여기서는 **전체 집합**으로 펼쳐 둔다 —
   * 체크박스는 "켜짐/꺼짐" 두 상태뿐이고, NULL 과 전체 배열의 차이는 저장할 때만 쓴다.
   */
  const [tabs, setTabs] = useState<Set<OptionalTab>>(() => enabledTabs(trip.enabledTabs));

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  const toggleTab = (key: OptionalTab) =>
    setTabs((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          destination: form.destination.trim() || null,
          startDate: form.startDate || null,
          endDate: form.endDate || null,
          coverEmoji: form.coverEmoji,
          roundingUnit: form.roundingUnit,
          /**
           * **전부 켠 상태는 `null` 로 보낸다.** 전체 배열을 저장하면 나중에 탭이
           * 새로 생겼을 때 이 여행에만 안 나타난다 (`0012`·`trip-tabs.ts` 주석).
           * 모임은 계획 탭이 없으므로 아예 보내지 않는다.
           */
          ...(trip.kind === 'drink'
            ? {}
            : {
                enabledTabs:
                  tabs.size === OPTIONAL_TABS.length ? null : normalizeTabs([...tabs]),
              }),
        }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '저장하지 못했습니다');
        return;
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 1800);
      router.refresh();
    } catch {
      setError('네트워크 상태를 확인해 주세요');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="pb-6">
      <SectionTitle
        action={
          canEdit ? (
            <Button
              variant="link"
              size="sm"
              onClick={() => setOpen((v) => !v)}
              className="px-1.5 py-0.5 text-caption"
              aria-expanded={open}
            >
              {open ? '접기' : '수정'}
            </Button>
          ) : undefined
        }
      >
        여행 정보
      </SectionTitle>

      {!open ? (
        <Card>
          <p className="text-body font-medium">
            {trip.coverEmoji} {trip.name}
          </p>
          <p className="pt-0.5 text-meta text-(--color-ink-soft)">
            {[
              trip.destination,
              trip.startDate && trip.endDate
                ? `${trip.startDate} ~ ${trip.endDate}`
                : (trip.startDate ?? trip.endDate ?? '기간 미정'),
              `${trip.baseCurrency} · ${trip.roundingUnit === 1 ? '원 단위 정산' : `${trip.roundingUnit.toLocaleString('ko-KR')}원 단위 정산`}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </Card>
      ) : (
        <Card>
          <form onSubmit={submit} className="space-y-4">
            <div className="-mx-1 flex gap-2 overflow-x-auto scrollbar-none px-1 pb-1">
              {EMOJIS.map((e) => (
                <Button
                  key={e}
                  variant="tonal"
                  size="sm"
                  selected={form.coverEmoji === e}
                  onClick={() => set('coverEmoji', e)}
                  className="text-xl"
                >
                  {e}
                </Button>
              ))}
            </div>

            <Field label="여행 이름">
              <input
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
                maxLength={60}
                required
                className={inputClass}
              />
            </Field>

            <Field label="목적지">
              <input
                value={form.destination}
                onChange={(e) => set('destination', e.target.value)}
                maxLength={60}
                placeholder="예) 오사카"
                className={inputClass}
              />
            </Field>

            {/* 날짜 두 칸을 좁은 화면에서 나란히 두면 겹친다 — 이유는 `new-trip.tsx` 주석 참고 */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="시작일">
                <input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => set('startDate', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field label="종료일">
                <input
                  type="date"
                  value={form.endDate}
                  min={form.startDate || undefined}
                  onChange={(e) => set('endDate', e.target.value)}
                  className={inputClass}
                />
              </Field>
            </div>

            <Field label="정산 반올림 단위">
              <div className="flex gap-1.5">
                {ROUNDING.map((r) => (
                  <Button
                    key={r.value}
                    variant="tonal"
                    selected={form.roundingUnit === r.value}
                    onClick={() => set('roundingUnit', r.value)}
                    className="flex-1 px-2 py-2.5 text-meta"
                  >
                    {r.label}
                  </Button>
                ))}
              </div>
            </Field>
            {trip.kind !== 'drink' && (
              <Field label="쓸 탭 고르기">
                <div className="space-y-1.5">
                  {OPTIONAL_TABS.map((tab) => (
                    <label
                      key={tab.key}
                      className="flex items-center gap-2.5 rounded-(--radius-chip) px-1 py-1.5"
                    >
                      <input
                        type="checkbox"
                        checked={tabs.has(tab.key)}
                        onChange={() => toggleTab(tab.key)}
                        className={`size-4 shrink-0 accent-(--color-brand) ${FOCUS_RING}`}
                      />
                      <span aria-hidden className="text-base">
                        {tab.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-body">{tab.label}</span>
                        <span className="block text-caption text-(--color-ink-soft)">
                          {tab.hint}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              </Field>
            )}
            {trip.kind !== 'drink' && (
              <p className="-mt-2 text-caption leading-relaxed text-(--color-ink-soft)">
                끈 탭은 하단 탭바와 홈의 &lsquo;더보기&rsquo; 에서 사라집니다.{' '}
                <strong>입력한 내용은 지워지지 않고</strong> 다시 켜면 그대로 보입니다.
                지출·정산은 이 앱의 핵심이라 끌 수 없습니다.
              </p>
            )}

            <p className="-mt-2 text-caption leading-relaxed text-(--color-ink-soft)">
              송금 금액을 이 단위로 맞춥니다. 반올림으로 생기는 차액은 가장 많이 받을 사람이
              흡수합니다. 이미 저장된 지출·분담액은 바뀌지 않습니다.
            </p>

            {/* 기준 통화는 바꾸지 않는다 — 이미 저장된 amount_base 의 의미가 달라진다 */}
            <p className="text-caption text-(--color-ink-soft)">
              기준 통화는 <strong>{trip.baseCurrency}</strong> 로 고정입니다. 지출이 이 통화로
              환산되어 저장되므로 나중에 바꾸면 과거 금액의 의미가 달라집니다.
            </p>

            {error && <p className="text-body text-(--color-minus)">{error}</p>}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              block
              // 저장 성공을 버튼 자리에서 알린다 (1.8초 뒤 기본으로 돌아간다)
              state={busy ? 'loading' : error ? 'error' : saved ? 'success' : 'idle'}
              loadingLabel="저장 중…"
              disabled={form.name.trim().length === 0}
            >
              {saved ? '저장됨' : '저장'}
            </Button>
          </form>
        </Card>
      )}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="text-caption font-medium text-(--color-ink-soft)">{label}</span>
      {children}
    </label>
  );
}

const inputClass = INPUT_CLASS;

/* ────────────────────────── 여행 관리 (총무 전용) ────────────────────────── */

function TripDanger({
  tripId,
  tripName,
  baseCurrency,
  archived,
  info,
}: {
  tripId: string;
  tripName: string;
  baseCurrency: string;
  archived: boolean;
  info: DeletionInfo | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');

  async function toggleArchive() {
    setBusy('archive');
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived: !archived }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '처리하지 못했습니다');
        return;
      }
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function destroy() {
    setBusy('delete');
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmName: typed }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setError(data.error ?? '삭제하지 못했습니다');
        return;
      }
      router.replace('/');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="pb-6">
      <SectionTitle>여행 관리</SectionTitle>

      <Card className="space-y-3">
        <div>
          <p className="text-body font-medium">{archived ? '보관 해제' : '보관하기'}</p>
          <p className="pt-0.5 text-caption leading-relaxed text-(--color-ink-soft)">
            {archived
              ? '목록 위쪽으로 다시 올라옵니다.'
              : '목록의 “지난 여행”으로 내려갑니다. 기록은 그대로 남고 언제든 되돌릴 수 있습니다.'}
          </p>
        </div>
        <Button
          block
          onClick={toggleArchive}
          state={busy === 'archive' ? 'loading' : 'idle'}
          loadingLabel="처리 중…"
          disabled={busy !== null}
        >
          {archived ? '보관 해제' : '보관하기'}
        </Button>
      </Card>

      <div className="pt-3">
        <Card className="space-y-3 border-(--color-minus)/30">
          <div>
            <p className="text-body font-medium text-(--color-minus)">여행 영구 삭제</p>
            <p className="pt-0.5 text-caption leading-relaxed text-(--color-ink-soft)">
              되돌릴 수 없습니다. <strong>다른 멤버의 정산 기록도 함께 사라집니다.</strong>
              {' 지우기 전에 '}
              <span className="font-medium">보관</span>
              {' 을 먼저 고려해 주세요.'}
            </p>
          </div>

          {info && (
            <ul className="space-y-0.5 rounded-(--radius-control) bg-(--color-muted) px-3.5 py-2.5 text-caption text-(--color-ink-soft)">
              <li>
                지출 {info.expenses}건 (
                <Money minor={info.expenseTotal} currency={baseCurrency} />)
              </li>
              <li>일정 {info.items}건 · 멤버 {info.members}명</li>
              {info.unsettled > 0 && (
                <li className="pt-1 font-medium text-(--color-minus)">
                  아직 오가야 할 돈 <Money minor={info.unsettled} currency={baseCurrency} /> 이
                  남아 있습니다. 지우면 누가 누구에게 보낼지가 사라집니다.
                </li>
              )}
            </ul>
          )}

          {!confirming ? (
            // 무게가 필요한 자리라 테두리를 더한다 (`danger` 변형은 테두리가 기본이 아니다)
            <Button
              variant="danger"
              block
              onClick={() => setConfirming(true)}
              className="border border-(--color-minus)/40"
            >
              여행 삭제
            </Button>
          ) : (
            <div className="space-y-2">
              <label className="block space-y-1.5">
                <span className="text-caption text-(--color-ink-soft)">
                  확인을 위해 여행 이름 <strong>{tripName}</strong> 을 그대로 입력해 주세요
                </span>
                <input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  autoFocus
                  placeholder={tripName}
                  className={INPUT_CLASS_ERROR}
                />
              </label>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setConfirming(false);
                    setTyped('');
                    setError(null);
                  }}
                >
                  취소
                </Button>
                {/*
                  영구 삭제만 **꽉 찬 빨강**이다. 이 화면에서 되돌릴 수 없는 동작은 이것뿐이고,
                  나머지 빨간 글자 버튼들과 같은 무게로 두면 구분이 되지 않는다.
                */}
                <Button
                  variant="danger-solid"
                  onClick={destroy}
                  state={busy === 'delete' ? 'loading' : 'idle'}
                  loadingLabel="삭제 중…"
                  disabled={busy !== null || typed.trim() !== tripName.trim()}
                  className="flex-1"
                >
                  영구 삭제
                </Button>
              </div>
            </div>
          )}

          {error && <p className="text-meta text-(--color-minus)">{error}</p>}
        </Card>
      </div>
    </section>
  );
}
