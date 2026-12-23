import { Routes } from '@angular/router';
import { TasksComponent } from './pages/tasks/tasks.component';
import { TaskComponent } from './pages/task/task.component';
import { StartComponent } from './pages/start/start.component';
import { AdminComponent } from './pages/admin/admin.component';
import { AuthComponent } from './pages/auth/auth.component';
import { ProfileComponent } from './pages/profile/profile.component';
import { ForumListComponent } from './pages/forum/forum-list.component';
import { ForumNewComponent } from './pages/forum/forum-new.component';
import { ForumThreadComponent } from './pages/forum/forum-thread.component';
import { DonateComponent } from './pages/donate/donate.component';

export const routes: Routes = [
  { path: '', component: TasksComponent },
  { path: 'task/:id', component: TaskComponent },
  { path: 'forum', component: ForumListComponent },
  { path: 'forum/new', component: ForumNewComponent },
  { path: 'forum/:id', component: ForumThreadComponent },
  { path: 'donate', component: DonateComponent },
  { path: 'login', component: AuthComponent },
  { path: 'u/:name', component: ProfileComponent },
  { path: 'start', component: StartComponent },
  { path: 'admin', component: AdminComponent },
  { path: '**', redirectTo: '' }
];
