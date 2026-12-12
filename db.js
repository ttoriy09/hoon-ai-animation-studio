const DB_NAME = 'hoon-animation-studio';
const DB_VERSION = 1;
const PROJECTS = 'projects';

let database;

export function openDatabase() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('이 브라우저는 IndexedDB를 지원하지 않습니다.'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PROJECTS)) db.createObjectStore(PROJECTS, { keyPath: 'id' });
    };
    request.onsuccess = () => {
      database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error || new Error('로컬 데이터베이스를 열지 못했습니다.'));
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('로컬 저장소 요청에 실패했습니다.'));
  });
}

export async function listProjects() {
  if (!database) throw new Error('데이터베이스가 아직 열리지 않았습니다.');
  return requestResult(database.transaction(PROJECTS, 'readonly').objectStore(PROJECTS).getAll());
}

export async function saveProject(project) {
  if (!database) throw new Error('데이터베이스가 아직 열리지 않았습니다.');
  const transaction = database.transaction(PROJECTS, 'readwrite');
  transaction.objectStore(PROJECTS).put(project);
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(project);
    transaction.onerror = () => reject(transaction.error || new Error('프로젝트를 저장하지 못했습니다.'));
    transaction.onabort = () => reject(transaction.error || new Error('프로젝트 저장이 취소되었습니다.'));
  });
}

export async function deleteProject(id) {
  if (!database) throw new Error('데이터베이스가 아직 열리지 않았습니다.');
  const transaction = database.transaction(PROJECTS, 'readwrite');
  transaction.objectStore(PROJECTS).delete(id);
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error('프로젝트를 삭제하지 못했습니다.'));
    transaction.onabort = () => reject(transaction.error || new Error('프로젝트 삭제가 취소되었습니다.'));
  });
}
