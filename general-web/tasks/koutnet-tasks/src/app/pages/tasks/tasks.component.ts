import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TaskService } from '../../services/task.service';
import { I18nService } from '../../services/i18n.service';
import { TaskCardComponent } from '../../components/task-card/task-card.component';
import { DIFF_ORDER, TaskItem } from '../../models';

@Component({
  selector: 'app-tasks',
  imports: [CommonModule, FormsModule, TaskCardComponent],
  templateUrl: './tasks.component.html',
  styleUrl: './tasks.component.css'
})
export class TasksComponent {
  readonly svc = inject(TaskService);
  readonly i18n = inject(I18nService);

  readonly search = signal('');
  readonly role = signal('');
  readonly category = signal('');
  readonly subcategory = signal('');
  readonly sort = signal<'updated' | 'difficulty' | 'title'>('updated');
  readonly page = signal(1);
  readonly pageSize = 12;

  readonly roles = computed(() =>
    [...new Set(this.svc.tasks().map((t) => t.role || 'developer'))].sort()
  );

  readonly categories = computed(() =>
    [...new Set(
      this.svc.tasks()
        .filter((t) => !this.role() || (t.role || 'developer') === this.role())
        .map((t) => t.category)
        .filter((c): c is string => !!c)
    )].sort()
  );

  readonly subcategories = computed(() =>
    [...new Set(
      this.svc.tasks()
        .filter((t) =>
          (!this.role() || (t.role || 'developer') === this.role()) &&
          (!this.category() || t.category === this.category())
        )
        .map((t) => t.subcategory)
        .filter((s): s is string => !!s)
    )].sort()
  );

  readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const list = this.svc.tasks().filter((t) =>
      (!this.role() || (t.role || 'developer') === this.role()) &&
      (!this.category() || t.category === this.category()) &&
      (!this.subcategory() || t.subcategory === this.subcategory()) &&
      (!q || (t.title + ' ' + t.description + ' ' + t.labels.join(' ')).toLowerCase().includes(q))
    );
    const s = this.sort();
    return [...list].sort((a: TaskItem, b: TaskItem) => {
      // solved tasks always go to the end
      const da = a.status === 'solved' ? 1 : 0;
      const db = b.status === 'solved' ? 1 : 0;
      if (da !== db) return da - db;
      return s === 'title'
        ? a.title.localeCompare(b.title)
        : s === 'difficulty'
          ? (DIFF_ORDER[a.difficulty] ?? 3) - (DIFF_ORDER[b.difficulty] ?? 3)
          : String(b.updatedAt).localeCompare(String(a.updatedAt));
    });
  });

  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.filtered().length / this.pageSize))
  );

  readonly paged = computed(() => {
    const p = Math.min(this.page(), this.totalPages());
    return this.filtered().slice((p - 1) * this.pageSize, p * this.pageSize);
  });

  readonly pages = computed(() =>
    Array.from({ length: this.totalPages() }, (_, i) => i + 1)
  );

  setRole(v: string): void {
    this.role.set(v); this.category.set(''); this.subcategory.set(''); this.page.set(1);
  }
  setCategory(v: string): void {
    this.category.set(v); this.subcategory.set(''); this.page.set(1);
  }
  setSubcategory(v: string): void {
    this.subcategory.set(v); this.page.set(1);
  }
}
