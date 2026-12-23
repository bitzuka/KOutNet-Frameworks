import { Component, Input, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { TaskItem } from '../../models';
import { I18nService } from '../../services/i18n.service';

@Component({
  selector: 'app-task-card',
  imports: [CommonModule, RouterLink],
  templateUrl: './task-card.component.html',
  styleUrl: './task-card.component.css'
})
export class TaskCardComponent {
  @Input({ required: true }) task!: TaskItem;
  readonly i18n = inject(I18nService);
}
