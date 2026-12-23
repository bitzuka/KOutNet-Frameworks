import { Component, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TaskService } from '../../services/task.service';
import { I18nService } from '../../services/i18n.service';
import { TaskCardComponent } from '../../components/task-card/task-card.component';
import { DIFF_ORDER, TaskItem } from '../../models';

interface GuideStep { t: string; d: string; l?: string; href?: string }

@Component({
  selector: 'app-start',
  imports: [CommonModule, TaskCardComponent],
  templateUrl: './start.component.html'
})
export class StartComponent {
  readonly svc = inject(TaskService);
  readonly i18n = inject(I18nService);

  readonly steps: readonly GuideStep[] = [
    { t: 'g1_t', d: 'g1_d', l: 'g1_l', href: 'https://invent.kde.org/bitzuka/koutnetwork' },
    { t: 'g2_t', d: 'g2_d', l: 'g2_l', href: 'https://t.me/KOutNet' },
    { t: 'g3_t', d: 'g3_d' },
    { t: 'g4_t', d: 'g4_d' },
    { t: 'g5_t', d: 'g5_d' },
    { t: 'g6_t', d: 'g6_d' }
  ];

  readonly groups = computed(() => {
    const map = new Map<string, TaskItem[]>();
    for (const t of this.svc.tasks()) {
      if (!t.milestone) continue;
      const arr = map.get(t.milestone) ?? [];
      arr.push(t);
      map.set(t.milestone, arr);
    }
    return [...map.entries()]
      .map(([milestone, tasks]) => ({
        milestone,
        tasks: [...tasks].sort(
          (a, b) => (DIFF_ORDER[a.difficulty] ?? 3) - (DIFF_ORDER[b.difficulty] ?? 3)
        )
      }))
      .sort((a, b) => a.milestone.localeCompare(b.milestone));
  });
}
