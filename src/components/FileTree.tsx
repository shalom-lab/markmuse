import { useState, useEffect, useRef } from 'react';
import { FolderInput, SquareCheckBig, Trash2 } from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { Toast } from './Toast';
import { buildFileTree, removeFile, removeFolder, createFile, createFolder, renameFileOrFolder } from '../storage/fileTreeService';
import { canMoveSelection, deleteSelected, moveSelected, selectionRoots, type BatchResult } from '../storage/opfsFs';
import { startJournal } from '../sync/journal';
import { getGitHubConfig } from '../services/settingsStorage';
import { syncAllMarkdownFiles } from '../sync/syncEngine';
import { showToast } from '../utils/toast';
import type { FileTreeNode } from '../types/type';

interface Props {
    currentFilePath?: string | null;
    onSelectFile: (filePath: string) => void;
    onMutate: (path: string, operation: () => Promise<string | null>) => Promise<void>;
    onBatchMutate: (operation: () => Promise<BatchResult>) => Promise<BatchResult>;
    isCollapsed?: boolean;
    onToggleCollapse?: () => void;
}

interface TreeSelection {
    active: boolean;
    selected: Set<string>;
    toggle: (path: string) => void;
    startDrag: (event: React.DragEvent, path: string) => void;
    endDrag: () => void;
    target: (path: string) => React.HTMLAttributes<HTMLDivElement>;
    dropPath: string | null;
}

interface TreeNodeProps {
    selection: TreeSelection;
    node: FileTreeNode;
    level: number;
    currentFilePath?: string | null;
    expandedPaths: Set<string>;
    onToggle: (path: string) => void;
    onSelect: (path: string) => void;
    onDelete: (path: string, type: 'file' | 'folder', name: string) => void;
    onCreate: (type: 'file' | 'folder', parentPath: string | null) => void;
    onMove: (path: string) => void;
    onRename: (oldPath: string, newName: string) => Promise<void>;
    creatingNode?: CreatingNode | null;
    creatingName?: string;
    setCreatingName?: (name: string) => void;
    creatingInputRef?: React.RefObject<HTMLInputElement>;
    onCreateSave?: () => void;
    onCreateCancel?: () => void;
    onCreateKeyDown?: (e: React.KeyboardEvent) => void;
}

const TreeNode: React.FC<TreeNodeProps> = ({ 
    node, 
    selection,
    level, 
    currentFilePath,
    expandedPaths,
    onToggle,
    onSelect,
    onDelete,
    onCreate,
    onRename,
    onMove,
    creatingNode,
    creatingName = '',
    setCreatingName,
    creatingInputRef,
    onCreateSave,
    onCreateCancel,
    onCreateKeyDown
}) => {
    const isExpanded = expandedPaths.has(node.path);
    const isActive = node.type === 'file' && node.path === currentFilePath;
    const [isEditing, setIsEditing] = useState(false);
    const [editValue, setEditValue] = useState(node.name);
    const inputRef = useRef<HTMLInputElement | null>(null);

    const handleClick = () => {
        if (node.type === 'folder') {
            onToggle(node.path);
        } else if (selection.active) {
            selection.toggle(node.path);
        } else {
            onSelect(node.path);
        }
    };

    const handleDoubleClick = async (e: React.MouseEvent) => {
        e.stopPropagation();
        if (selection.active) return;
        setIsEditing(true);
        setEditValue(node.type === 'file' ? node.name.replace(/\.md$/, '') : node.name);
    };

    const handleRenameClick = (e: React.MouseEvent) => {
        e.stopPropagation();
        setIsEditing(true);
        setEditValue(node.type === 'file' ? node.name.replace(/\.md$/, '') : node.name);
    };

    const handleCreateFile = (e: React.MouseEvent) => {
        e.stopPropagation();
        onCreate('file', node.path);
    };

    const handleCreateFolder = (e: React.MouseEvent) => {
        e.stopPropagation();
        onCreate('folder', node.path);
    };

    useEffect(() => {
        if (isEditing && inputRef.current) {
            inputRef.current.focus();
            inputRef.current.select();
        }
    }, [isEditing]);

    const handleSave = async () => {
        console.log('handleSave 被调用', { editValue, nodeType: node.type, nodePath: node.path, nodeName: node.name });
        
        if (!editValue.trim()) {
            setIsEditing(false);
            setEditValue(node.name);
            return;
        }
        
        const newName = node.type === 'file' 
            ? editValue.trim().replace(/\.md$/, '') + '.md'
            : editValue.trim();
        
        console.log('计算的新名称:', newName);
        
        // 校验：如果名称没有变化，提示并退出编辑模式
        const currentName = node.type === 'file' ? node.name.replace(/\.md$/, '') : node.name;
        if (newName === currentName) {
            console.log('名称未变化，提示并退出编辑模式');
            showToast('名称未变化，未执行任何操作', { type: 'info' });
            setIsEditing(false);
            return;
        }
        
        // 名称不同，执行重命名
        try {
            console.log('调用 onRename', { path: node.path, newName });
            await onRename(node.path, newName);
            console.log('重命名成功');
            // 成功时 UI 会自动更新（通过 onRename 回调），这里只需要退出编辑模式
            setIsEditing(false);
        } catch (error: any) {
            // handleRename 内部已经显示了 toast，这里只需要恢复编辑状态
            // 不输出错误到控制台，避免重复显示（handleRename 已经处理了错误提示）
            setIsEditing(false);
            setEditValue(node.name);
        }
    };

    const handleCancel = () => {
        setIsEditing(false);
        setEditValue(node.name);
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleSave();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            handleCancel();
        }
    };

    const handleDelete = (e: React.MouseEvent) => {
        e.stopPropagation();
        onDelete(node.path, node.type, node.name);
    };

    return (
        <div>
            <div
                className={`group flex items-center px-2 py-1 hover:bg-gray-100 cursor-pointer rounded ${selection.dropPath === node.path ? 'bg-blue-100 ring-1 ring-inset ring-blue-500' : selection.selected.has(node.path) || isActive ? 'bg-blue-50' : ''}`}
                style={{ paddingLeft: `${level * 20 + 8}px` }}
                onClick={handleClick}
                onDoubleClick={handleDoubleClick}
                draggable={!isEditing}
                onDragStart={event => {
                    if ((event.target as HTMLElement).closest('button,input')) { event.preventDefault(); return; }
                    selection.startDrag(event, node.path);
                }}
                onDragEnd={selection.endDrag}
                {...(node.type === 'folder' ? selection.target(node.path) : {})}
            >
                {selection.active && <input type="checkbox" checked={selection.selected.has(node.path)}
                    aria-label={`选择 ${node.path}`} className="mr-1.5 shrink-0 accent-blue-600"
                    onClick={event => event.stopPropagation()} onChange={() => selection.toggle(node.path)} />}
                {node.type === 'folder' && (
                    <span className="mr-1 text-sm">
                        {isExpanded ? '📂' : '📁'}
                    </span>
                )}
                {node.type === 'file' && (
                    <span className="mr-1 text-sm">📄</span>
                )}
                {isEditing ? (
                    <div className="flex-1 flex items-center gap-1 min-w-0">
                        <input
                            ref={inputRef}
                            value={editValue}
                            onChange={(e) => {
                                const value = node.type === 'file' 
                                    ? e.target.value.replace(/\.md$/i, '')
                                    : e.target.value;
                                setEditValue(value);
                            }}
                            onKeyDown={handleKeyDown}
                            onClick={(e) => e.stopPropagation()}
                            className="flex-1 min-w-0 px-1 py-0.5 border border-blue-500 rounded text-sm focus:outline-none focus:ring-1 focus:ring-blue-400"
                            placeholder={node.type === 'file' ? '输入文件名' : '输入文件夹名'}
                        />
                        {node.type === 'file' && (
                            <span className="text-sm text-gray-500 whitespace-nowrap">.md</span>
                        )}
                        <button
                            onClick={async (e) => {
                                e.stopPropagation();
                                e.preventDefault();
                                await handleSave();
                            }}
                            className="px-2 py-0.5 bg-blue-500 text-white text-xs rounded hover:bg-blue-600 transition-colors whitespace-nowrap"
                            title="确定"
                            type="button"
                        >
                            确定
                        </button>
                    </div>
                ) : (
                    <span className="flex-1 text-sm truncate">{node.name}</span>
                )}
                
                {/* 操作按钮 - 悬停时显示 */}
                {!isEditing && !selection.active && (
                    <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 flex items-center space-x-1 ml-2">
                        {node.type === 'folder' && (
                            <>
                                <button
                                    onClick={handleCreateFile}
                                    className="p-1 hover:bg-gray-200 rounded text-xs"
                                    title="新建文件"
                                >
                                    📄
                                </button>
                                <button
                                    onClick={handleCreateFolder}
                                    className="p-1 hover:bg-gray-200 rounded text-xs"
                                    title="新建文件夹"
                                >
                                    📁
                                </button>
                            </>
                        )}
                        <button
                            onClick={handleRenameClick}
                            className="p-1 hover:bg-gray-200 rounded text-xs"
                            title="重命名"
                        >
                            ✏️
                        </button>
                        <button type="button" title="移动到…" aria-label="移动到…"
                                className="rounded p-1 text-slate-600 hover:bg-gray-200"
                                onClick={event => { event.stopPropagation(); onMove(node.path); }}>
                                <FolderInput className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                            onClick={handleDelete}
                            className="p-1 hover:bg-red-100 rounded text-red-500 text-xs"
                            title="删除"
                        >
                            🗑️
                        </button>
                    </div>
                )}
            </div>
            {node.type === 'folder' && isExpanded && (
                <div>
                    {/* 正在此文件夹下创建的新节点 */}
                    {creatingNode && creatingNode.parentPath === node.path && (
                        <div className="flex items-center px-2 py-1 hover:bg-gray-100 rounded" style={{ paddingLeft: `${(level + 1) * 20 + 8}px` }}>
                            <span className="mr-1 text-sm">
                                {creatingNode.type === 'folder' ? '📁' : '📄'}
                            </span>
                            <div className="flex-1 min-w-0 flex items-center gap-1">
                                <input
                                    ref={creatingInputRef}
                                    type="text"
                                    value={creatingName}
                                    onChange={(e) => {
                                        const value = creatingNode.type === 'file' 
                                            ? e.target.value.replace(/\.md$/i, '')
                                            : e.target.value;
                                        setCreatingName?.(value);
                                    }}
                                    onKeyDown={onCreateKeyDown}
                                    className="flex-1 min-w-0 px-1 py-0.5 border border-blue-400 rounded text-sm focus:outline-none focus:ring-1 focus:ring-blue-400"
                                    placeholder={creatingNode.type === 'file' ? '输入文件名' : '输入文件夹名'}
                                />
                                {creatingNode.type === 'file' && (
                                    <span className="text-sm text-gray-500 whitespace-nowrap">.md</span>
                                )}
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (onCreateSave) onCreateSave();
                                    }}
                                    className="px-2 py-0.5 bg-blue-500 text-white text-xs rounded hover:bg-blue-600 transition-colors whitespace-nowrap"
                                    title="确定"
                                >
                                    确定
                                </button>
                            </div>
                        </div>
                    )}
                    
                    {/* 子节点 */}
                    {node.children && node.children.map((child) => (
                        <TreeNode
                            key={child.path}
                            node={child}
                            selection={selection}
                            level={level + 1}
                            currentFilePath={currentFilePath}
                            expandedPaths={expandedPaths}
                            onToggle={onToggle}
                            onSelect={onSelect}
                            onDelete={onDelete}
                            onCreate={onCreate}
                            onRename={onRename}
                             onMove={onMove}
                            creatingNode={creatingNode}
                            creatingName={creatingName}
                            setCreatingName={setCreatingName}
                            creatingInputRef={creatingInputRef}
                            onCreateSave={onCreateSave}
                            onCreateCancel={onCreateCancel}
                            onCreateKeyDown={onCreateKeyDown}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};

interface CreatingNode {
    type: 'file' | 'folder';
    parentPath: string | null;
    tempId: string;
}

export default function FileTree({ currentFilePath, onSelectFile, onMutate, onBatchMutate, isCollapsed = false, onToggleCollapse }: Props) {
    const [fileTree, setFileTree] = useState<FileTreeNode[]>([]);
    const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set());
    const [creatingNode, setCreatingNode] = useState<CreatingNode | null>(null);
    const [creatingName, setCreatingName] = useState('');
    const creatingInputRef = useRef<HTMLInputElement | null>(null);
    const [deleteConfirm, setDeleteConfirm] = useState<{
        path: string;
        type: 'file' | 'folder';
        name: string;
    } | null>(null);
    const [toast, setToast] = useState<{
        message: string;
        type: 'info' | 'error';
    } | null>(null);
    const [isSyncing, setIsSyncing] = useState(false);

    const [movePaths, setMovePaths] = useState<string[]>([]);
    const [destination, setDestination] = useState<string | null>(null);
    const [moveError, setMoveError] = useState('');
    const [isMoving, setIsMoving] = useState(false);
    const [multi, setMulti] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [deletePaths, setDeletePaths] = useState<string[]>([]);
    const [deleteError, setDeleteError] = useState('');
    const [dropPath, setDropPath] = useState<string | null>(null);
    const [dragging, setDragging] = useState(false);
    const dragPaths = useRef<string[]>([]);
    const batchBusy = useRef(false);
    const moveDialog = useRef<HTMLDialogElement>(null);
    const batchDeleteDialog = useRef<HTMLDialogElement>(null);
    const marked = selectionRoots([...selected]);

    useEffect(() => {
        if (movePaths.length && moveDialog.current && !moveDialog.current.open) moveDialog.current.showModal();
    }, [movePaths]);
    useEffect(() => {
        if (deletePaths.length && batchDeleteDialog.current && !batchDeleteDialog.current.open) batchDeleteDialog.current.showModal();
    }, [deletePaths]);

    const openMove = (paths: string[], target: string | null = null) => {
        if (batchBusy.current) return;
        setMovePaths(selectionRoots(paths));
        setDestination(target);
        setMoveError('');
    };
    const closeMove = () => {
        moveDialog.current?.close();
        setMovePaths([]);
    };
    const closeBatchDelete = () => {
        batchDeleteDialog.current?.close();
        setDeletePaths([]);
        setDeleteError('');
    };
    const collectPaths = (nodes: FileTreeNode[]): string[] =>
        nodes.flatMap(node => [node.path, ...collectPaths(node.children ?? [])]);
    const collectFolders = (nodes: FileTreeNode[]): string[] =>
        nodes.flatMap(node => node.type === 'folder' ? [node.path, ...collectFolders(node.children ?? [])] : []);
    const destinations = ['', ...collectFolders(fileTree)].filter(path => canMoveSelection(movePaths, path));

    const stopDrag = () => {
        dragPaths.current = [];
        setDragging(false);
        setDropPath(null);
    };
    const selection: TreeSelection = {
        active: multi,
        selected,
        toggle: path => setSelected(previous => {
            const next = new Set(previous);
            if (next.has(path)) next.delete(path);
            else next.add(path);
            return next;
        }),
        startDrag: (event, path) => {
            if (batchBusy.current) { event.preventDefault(); return; }
            dragPaths.current = selected.has(path) ? marked : [path];
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('application/x-markmuse-entry', 'move');
            setDragging(true);
        },
        endDrag: stopDrag,
        dropPath,
        target: path => ({
            onDragOver: event => {
                if (!canMoveSelection(dragPaths.current, path)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setDropPath(path);
            },
            onDragLeave: event => {
                if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
                setDropPath(previous => previous === path ? null : previous);
            },
            onDrop: event => {
                const paths = dragPaths.current;
                if (!canMoveSelection(paths, path)) return;
                event.preventDefault();
                event.stopPropagation();
                stopDrag();
                openMove(paths, path);
            },
        }),
    };

    // 加载文件树
    const loadFileTree = async () => {
        try {
            const tree = await buildFileTree();
            setFileTree(tree);
            const existing = new Set(collectPaths(tree));
            setSelected(previous => {
                const valid = [...previous].filter(path => existing.has(path));
                return valid.length === previous.size ? previous : new Set(valid);
            });
        } catch (error) {
            console.error('加载文件树失败:', error);
        }
    };

    useEffect(() => {
        loadFileTree();
        const interval = setInterval(loadFileTree, 2000);
        return () => clearInterval(interval);
    }, []);

    // 自动展开包含当前文件的文件夹
    useEffect(() => {
        if (currentFilePath) {
            const parts = currentFilePath.split('/').filter(Boolean);
            const pathsToExpand = new Set<string>();
            let currentPath = '';
            for (const part of parts.slice(0, -1)) {
                currentPath = currentPath ? `${currentPath}/${part}` : part;
                pathsToExpand.add(currentPath);
            }
            setExpandedPaths(previous => new Set([...previous, ...pathsToExpand]));
        }
    }, [currentFilePath]);

    const handleToggle = (path: string) => {
        const newExpanded = new Set(expandedPaths);
        if (newExpanded.has(path)) {
            newExpanded.delete(path);
        } else {
            newExpanded.add(path);
        }
        setExpandedPaths(newExpanded);
    };

    useEffect(() => {
        const refresh = () => { void loadFileTree(); };
        window.addEventListener('markmuse-files-changed', refresh);
        return () => window.removeEventListener('markmuse-files-changed', refresh);
    }, []);

    const handleDelete = (path: string, type: 'file' | 'folder', name: string) => {
        setDeleteConfirm({ path, type, name });
    };

    const handleConfirmDelete = async () => {
        if (!deleteConfirm) return;

        try {
            const { path, type, name } = deleteConfirm;
            await onMutate(path, async () => {
                if (type === 'file') await removeFile(path);
                else await removeFolder(path);
                return null;
            });
            setDeleteConfirm(null);
            showToast(`${type === 'file' ? '文件' : '文件夹'} "${name}" 删除成功`, { type: 'success' });
            await loadFileTree();
        } catch (error) {
            console.error('删除失败:', error);
            showToast('删除失败，请重试', { type: 'error' });
        }
    };

    const handleStartCreate = (type: 'file' | 'folder', parentPath: string | null) => {
        // 确保父文件夹已展开
        if (parentPath !== null) {
            setExpandedPaths(prev => {
                const newSet = new Set(prev);
                newSet.add(parentPath);
                return newSet;
            });
        }
        
        setCreatingNode({
            type,
            parentPath,
            tempId: `temp-${Date.now()}`
        });
        setCreatingName('');
    };

    useEffect(() => {
        if (creatingNode && creatingInputRef.current) {
            creatingInputRef.current.focus();
        }
    }, [creatingNode]);

    const handleCreateSave = async () => {
        if (!creatingNode || !creatingName.trim()) {
            setCreatingNode(null);
            setCreatingName('');
            return;
        }

        try {
            const name = creatingName.trim();
            if (creatingNode.type === 'file') {
                // 构建完整逻辑路径
                const fileName = name.replace(/\.md$/, '');
                const fullPath = creatingNode.parentPath 
                    ? `${creatingNode.parentPath}/${fileName}.md`
                    : `${fileName}.md`;
                const newPath = await createFile(fullPath);
                await loadFileTree();
                setCreatingNode(null);
                setCreatingName('');
                onSelectFile(newPath);
            } else {
                // 构建完整逻辑路径
                const fullPath = creatingNode.parentPath 
                    ? `${creatingNode.parentPath}/${name}`
                    : name;
                await createFolder(fullPath);
                await loadFileTree();
                setCreatingNode(null);
                setCreatingName('');
            }
        } catch (error: any) {
            console.error('创建失败:', error);
            const errorMsg = error.message?.includes('已存在') 
                ? error.message 
                : '创建失败，请重试';
            setToast({ message: errorMsg, type: 'error' });
            // 创建失败时不关闭输入框，让用户修改后重试
        }
    };

    const handleCreateCancel = () => {
        setCreatingNode(null);
        setCreatingName('');
    };

    const handleCreateKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleCreateSave();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            handleCreateCancel();
        }
    };

    const handleRename = async (oldPath: string, newName: string): Promise<void> => {
        try {
            console.log('重命名:', { oldPath, newName });
            // renameFileOrFolder 接收的是新名称（不是完整路径），它会自动从 oldPath 提取父路径
            // 如果是文件，确保 .md 后缀
            const isFile = oldPath.endsWith('.md');
            const finalNewName = isFile && !newName.endsWith('.md') 
                ? `${newName}.md` 
                : newName;
            
            await onMutate(oldPath, () => renameFileOrFolder(oldPath, finalNewName));
            await loadFileTree();
        } catch (error: any) {
            // 显示错误提示（不输出到控制台，避免重复显示）
            const errorMessage = error?.message || '重命名失败，请重试';
            showToast(errorMessage, { type: 'error' });
            // 不重新抛出错误，避免错误堆栈显示在控制台
            // 调用方通过返回值或状态来判断操作是否成功
        }
    };

    const runBatch = async (paths: string[], target: string | null) => {
        const log = startJournal(target === null ? '批量删除' : paths.length > 1 ? '批量移动' : '移动文件或文件夹');
        try {
            const result = await onBatchMutate(() => target === null ? deleteSelected(paths) : moveSelected(paths, target));
            for (const { from, to } of result.changed) log.add(to === null ? '删除本地' : `${from} → ${to}`, from);
            for (const { path, reason } of result.failed) log.add(reason, path);
            log.finish(result.failed.length ? (result.changed.length ? '部分完成' : '失败') : '完成',
                `${target === null ? '删除' : '移动'} ${result.changed.length} 项${result.failed.length ? ` · 未完整处理 ${result.failed.length} 项` : ''} · 未修改 GitHub`);
            return result;
        } catch (error) {
            for (const path of paths) log.add('目标或来源未通过检查，或操作无法完成', path);
            log.finish('失败', '本地操作未完成，未修改 GitHub');
            throw error;
        }
    };

    const applyBatchSelection = (result: BatchResult) => {
        setSelected(previous => new Set([...previous].filter(path =>
            !result.changed.some(({ from }) => path === from || path.startsWith(from + '/')))));
    };

    const confirmMove = async () => {
        if (!movePaths.length || destination === null || !destinations.includes(destination) || batchBusy.current) return;
        batchBusy.current = true;
        setIsMoving(true);
        setMoveError('');
        try {
            const result = await runBatch(movePaths, destination);
            applyBatchSelection(result);
            setExpandedPaths(previous => {
                const next = new Set(previous);
                const parts = destination.split('/').filter(Boolean);
                parts.forEach((_, index) => next.add(parts.slice(0, index + 1).join('/')));
                return next;
            });
            closeMove();
            showToast(result.failed.length ? `已移动 ${result.changed.length} 项。另有 ${result.failed.length} 项需检查，详见日志。`
                : `已移动 ${result.changed.length} 项到${destination ? '「' + destination + '」' : '根目录'}`,
                { type: result.failed.length ? 'warning' : 'success' });
        } catch (error) {
            setMoveError(error instanceof Error ? error.message : '移动失败，请重试');
        } finally {
            await loadFileTree();
            batchBusy.current = false;
            setIsMoving(false);
        }
    };

    const confirmBatchDelete = async () => {
        if (!deletePaths.length || batchBusy.current) return;
        batchBusy.current = true;
        setIsMoving(true);
        setDeleteError('');
        try {
            const result = await runBatch(deletePaths, null);
            applyBatchSelection(result);
            closeBatchDelete();
            showToast(result.failed.length ? `已删除 ${result.changed.length} 项，另有 ${result.failed.length} 项未完整删除，详见日志。`
                : `已删除 ${result.changed.length} 项`, { type: result.failed.length ? 'warning' : 'success' });
        } catch (error) {
            setDeleteError(error instanceof Error ? error.message : '删除失败，请重试');
        } finally {
            await loadFileTree();
            batchBusy.current = false;
            setIsMoving(false);
        }
    };

    const handleSync = async () => {
        const githubConfig = getGitHubConfig();
        if (!githubConfig || !githubConfig.repo || !githubConfig.token) {
            showToast('请先在设置中配置 GitHub 仓库地址和 Token', { type: 'warning' });
            return;
        }

        if (isSyncing) {
            return;
        }

        setIsSyncing(true);
        try {
            // getGitHubConfig() 已经返回了解析后的 owner 和 repo，不需要再次 split
            if (!githubConfig.owner || !githubConfig.repo) {
                showToast('GitHub 仓库配置无效，请重新配置', { type: 'error' });
                return;
            }
            const config = {
                token: githubConfig.token,
                owner: githubConfig.owner,
                repo: githubConfig.repo,
                branch: githubConfig.branch || 'main',
                basePath: githubConfig.basePath || ''
            };
            console.log('🚀 开始增量推送，配置:', { owner: config.owner, repo: config.repo, basePath: config.basePath, branch: config.branch });
            const syncResult = await syncAllMarkdownFiles(config);
            console.log('📊 同步结果:', syncResult);
            if (syncResult.errors.length > 0) {
                console.error('❌ 同步错误:', syncResult.errors);
                // 检查是否有权限错误
                const hasPermissionError = syncResult.errors.some(e => e.includes('权限不足') || e.includes('403'));
                if (hasPermissionError) {
                    showToast('Token 权限不足，请检查 Token 是否有写入权限', { type: 'error' });
                } else {
                    showToast(syncResult.errors[0], { type: 'warning' });
                }
            } else if (syncResult.pushed === 0 && syncResult.skipped > 0) {
                showToast('所有文件已是最新，无需同步', { type: 'info' });
            } else {
                showToast(`增量推送成功：推送 ${syncResult.pushed} 个文件`, { type: 'success' });
            }
        } catch (error: any) {
            console.error('增量推送失败:', error);
            // 检查是否是权限或分支错误
            const errorMsg = error.message || '请重试';
            if (errorMsg.includes('权限不足') || errorMsg.includes('403')) {
                showToast('Token 权限不足，请检查 Token 是否有 "Contents" 的 "Read and write" 权限', { type: 'error' });
            } else if (errorMsg.includes('分支') || errorMsg.includes('404')) {
                showToast(`分支或仓库配置错误：${errorMsg}`, { type: 'error' });
            } else {
                showToast(`增量推送失败：${errorMsg}`, { type: 'error' });
            }
        } finally {
            setIsSyncing(false);
        }
    };

    const toolbarIcon = 'grid size-7 shrink-0 place-items-center rounded transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500';
    const toolbarNeutral = toolbarIcon + ' text-gray-600 hover:bg-gray-100';

    return (
        <div className="h-full flex flex-col relative overflow-hidden">
            {/* 工具栏 - 始终显示 */}
            <div className="flex-none flex items-center justify-end px-2 py-2 border-b sticky top-0 bg-white z-10">
                <div className="flex items-center space-x-1">
                    {!isCollapsed && (
                        <>
                            <button type="button" aria-label="多选" aria-pressed={multi}
                                onClick={() => { setMulti(!multi); setSelected(new Set()); }}
                                className={multi ? toolbarIcon + ' bg-blue-50 text-blue-700 hover:bg-blue-100' : toolbarNeutral}
                                title={multi ? '退出多选' : '多选文件和文件夹'}>
                                <SquareCheckBig size={15} aria-hidden="true" />
                            </button>
                            <button type="button" aria-label="新建文件"
                                onClick={() => handleStartCreate('file', null)}
                                className={toolbarNeutral}
                                title="新建文件"
                            >
                                <span className="text-sm leading-none" aria-hidden="true">📄</span>
                            </button>
                            <button type="button" aria-label="新建文件夹"
                                onClick={() => handleStartCreate('folder', null)}
                                className={toolbarNeutral}
                                title="新建文件夹"
                            >
                                <span className="text-sm leading-none" aria-hidden="true">📁</span>
                            </button>
                        </>
                    )}
                    {onToggleCollapse && (
                        <button
                            onClick={onToggleCollapse}
                            className="p-1.5 hover:bg-gray-100 rounded text-gray-600 transition-colors ml-1"
                            title={isCollapsed ? "展开目录" : "折叠目录"}
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                {isCollapsed ? (
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                                ) : (
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                                )}
                            </svg>
                        </button>
                    )}
                </div>
            </div>
            
            {!isCollapsed && (
                <>
                    {multi && <div className="flex flex-wrap items-center justify-between gap-1 border-b bg-blue-50/50 px-2 py-1.5 text-xs text-slate-700">
                        <span role="status">已选 {marked.length} 项</span>
                        <div className="flex gap-1">
                            <button type="button" disabled={!marked.length || isMoving} onClick={() => openMove(marked)}
                                className="inline-flex items-center gap-1 rounded px-1.5 py-1 hover:bg-blue-100 disabled:opacity-40">
                                <FolderInput size={13} aria-hidden="true" />批量移动</button>
                            <button type="button" disabled={!marked.length || isMoving} onClick={() => { setDeletePaths(marked); setDeleteError(''); }}
                                className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-rose-800 hover:bg-rose-100 disabled:opacity-40">
                                <Trash2 size={13} aria-hidden="true" />批量删除</button>
                        </div>
                    </div>}
                    {dragging && <div {...selection.target('')} className={`mx-2 mt-2 rounded border border-dashed px-2 py-1.5 text-xs ${dropPath === '' ? 'border-blue-600 bg-blue-100 text-blue-800' : 'border-slate-300 text-slate-600'}`}>
                        拖到这里移至根目录
                    </div>}
                    <div className="flex-1 overflow-y-auto overflow-x-hidden p-2 min-w-0">
                        <div className="min-w-[240px]">
                            {fileTree.length === 0 && !creatingNode ? (
                                <div className="text-center text-gray-400 text-sm py-8">
                                    暂无文件，点击上方按钮创建
                                </div>
                            ) : (
                                <>
                                    {/* 正在创建的新节点 */}
                                    {creatingNode && creatingNode.parentPath === null && (
                                        <div className="flex items-center px-2 py-1 hover:bg-gray-100 rounded" style={{ paddingLeft: '8px' }}>
                                            <span className="mr-1 text-sm">
                                                {creatingNode.type === 'folder' ? '📁' : '📄'}
                                            </span>
                                            <div className="flex-1 min-w-0 flex items-center gap-1">
                                                <input
                                                    ref={creatingInputRef}
                                                    type="text"
                                                    value={creatingName}
                                                    onChange={(e) => {
                                                        const value = creatingNode.type === 'file' 
                                                            ? e.target.value.replace(/\.md$/i, '')
                                                            : e.target.value;
                                                        setCreatingName?.(value);
                                                    }}
                                                    onKeyDown={handleCreateKeyDown}
                                                    className="flex-1 min-w-0 px-1 py-0.5 border border-blue-400 rounded text-sm focus:outline-none focus:ring-1 focus:ring-blue-400"
                                                    placeholder={creatingNode.type === 'file' ? '输入文件名' : '输入文件夹名'}
                                                />
                                                {creatingNode.type === 'file' && (
                                                    <span className="text-sm text-gray-500 whitespace-nowrap">.md</span>
                                                )}
                                                <button
                                                    onClick={async (e) => {
                                                        e.stopPropagation();
                                                        e.preventDefault();
                                                        await handleCreateSave();
                                                    }}
                                                    className="px-2 py-0.5 bg-blue-500 text-white text-xs rounded hover:bg-blue-600 transition-colors whitespace-nowrap"
                                                    title="确定"
                                                    type="button"
                                                >
                                                    确定
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                    
                                    {/* 文件树节点 */}
                                    {fileTree.map((node) => (
                                        <TreeNode
                                            key={node.path}
                                            node={node}
                                            level={0}
                                            currentFilePath={currentFilePath}
                                            expandedPaths={expandedPaths}
                                            onToggle={handleToggle}
                                            onSelect={onSelectFile}
                                            onDelete={handleDelete}
                                            onCreate={handleStartCreate}
                                            onRename={handleRename}
                                            selection={selection}
                                            onMove={path => openMove([path])}
                                            creatingNode={creatingNode}
                                            creatingName={creatingName}
                                            setCreatingName={setCreatingName}
                                            creatingInputRef={creatingInputRef}
                                            onCreateSave={handleCreateSave}
                                            onCreateCancel={handleCreateCancel}
                                            onCreateKeyDown={handleCreateKeyDown}
                                        />
                                    ))}
                                </>
                            )}
                        </div>
                    </div>
                </>
            )}

            {isCollapsed && (
                <div className="flex-1 border-r border-gray-200">
                </div>
            )}

            {/* 底部增量推送按钮 */}
            <div className="flex-none bg-white">
                {isCollapsed ? (
                    <div className="flex items-center justify-end px-2 py-2">
                        <button
                            onClick={handleSync}
                            disabled={isSyncing}
                            className={`p-1.5 hover:bg-gray-100 rounded text-gray-600 transition-colors ${
                                isSyncing ? 'cursor-not-allowed opacity-50' : ''
                            }`}
                            title="增量推送"
                        >
                            {isSyncing ? (
                                <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                </svg>
                            ) : (
                                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                                </svg>
                            )}
                        </button>
                    </div>
                ) : (
                    <div className="px-2 py-2">
                        <button
                            onClick={handleSync}
                            disabled={isSyncing}
                            className={`w-full flex items-center justify-center gap-2 px-4 py-3 rounded transition-all duration-300 ease-in-out border ${
                                isSyncing
                                    ? 'bg-gray-100 border-gray-300 text-gray-400 cursor-not-allowed'
                                    : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50 hover:border-gray-400 active:bg-gray-100'
                            } text-base font-medium`}
                        >
                            {isSyncing ? (
                                <>
                                    <svg className="animate-spin h-5 w-5 flex-shrink-0" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                    </svg>
                                    <span className="whitespace-nowrap">推送中...</span>
                                </>
                            ) : (
                                <>
                                    <svg className="h-5 w-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                                    </svg>
                                    <span className="whitespace-nowrap">增量推送</span>
                                </>
                            )}
                        </button>
                    </div>
                )}
            </div>

            {movePaths.length > 0 && (
                <dialog ref={moveDialog} aria-labelledby="move-file-title"
                    onCancel={event => { event.preventDefault(); if (!isMoving) closeMove(); }}
                    className="w-[calc(100%_-_2rem)] max-w-md rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-900/35">
                    <form onSubmit={event => { event.preventDefault(); void confirmMove(); }}>
                        <header className="border-b border-slate-100 px-5 py-4">
                            <h2 id="move-file-title" className="font-semibold">移动到文件夹</h2>
                            <p className="mt-1 break-all text-sm text-slate-500">{movePaths.length === 1 ? movePaths[0] : `已选 ${movePaths.length} 项（子项随文件夹一起移动）`}</p>
                        </header>
                        <div className="space-y-2 px-5 py-4">
                            <label htmlFor="move-file-target" className="block text-sm font-medium">目标文件夹</label>
                            <select id="move-file-target" value={destination === null ? 'none' : 'folder:' + destination}
                                onChange={event => { setDestination(event.target.value.slice(7)); setMoveError(''); }}
                                disabled={isMoving || !destinations.length}
                                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm">
                                <option value="none" disabled>{destinations.length ? '请选择目标文件夹' : '没有其他文件夹可选'}</option>
                                {destinations.map(path => <option key={path} value={'folder:' + path}>{path || '根目录'}</option>)}
                            </select>
                            {movePaths.length > 1 && <ul className="max-h-24 overflow-auto rounded bg-slate-50 p-2 text-xs text-slate-600">
                                {movePaths.map(path => <li key={path} className="break-all py-0.5">{path}</li>)}
                            </ul>}
                            <p className="text-xs text-slate-500">只移动本地文件，不删除 GitHub 上的旧路径。</p>
                            {moveError && <p role="alert" className="text-sm text-red-700">{moveError}</p>}
                        </div>
                        <footer className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">
                            <button type="button" onClick={closeMove} disabled={isMoving}
                                className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm disabled:opacity-50">取消</button>
                            <button type="submit" disabled={isMoving || destination === null || !destinations.includes(destination)}
                                className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
                                {isMoving ? '正在移动…' : '移动'}
                            </button>
                        </footer>
                    </form>
                </dialog>
            )}

            {deletePaths.length > 0 && <dialog ref={batchDeleteDialog} aria-labelledby="batch-delete-title"
                onCancel={event => { event.preventDefault(); if (!batchBusy.current) closeBatchDelete(); }}
                className="w-[calc(100%_-_2rem)] max-w-md rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-900/35">
                <h2 id="batch-delete-title" className="font-semibold">删除 {deletePaths.length} 项？</h2>
                <p className="mt-2 text-sm text-slate-600">文件夹内的全部内容也会删除。仅删除本地，不影响 GitHub。此操作无法撤销。</p>
                <ul className="mt-3 max-h-36 overflow-auto rounded bg-slate-50 p-2 text-sm text-slate-700">
                    {deletePaths.map(path => <li key={path} className="break-all px-1 py-0.5">{path}</li>)}
                </ul>
                {deleteError && <p role="alert" className="mt-2 text-sm text-rose-800">{deleteError}</p>}
                <div className="mt-4 flex justify-end gap-2">
                    <button autoFocus type="button" onClick={closeBatchDelete} disabled={isMoving}
                        className="rounded-md border border-slate-200 px-3 py-1.5 text-sm disabled:opacity-50">取消</button>
                    <button type="button" onClick={() => void confirmBatchDelete()} disabled={isMoving}
                        className="rounded-md bg-rose-700 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                        {isMoving ? '正在删除…' : '确认删除'}
                    </button>
                </div>
            </dialog>}

            <ConfirmDialog
                isOpen={!!deleteConfirm}
                title="确认删除"
                message={deleteConfirm
                    ? `确定要删除${deleteConfirm.type === 'file' ? '文件' : '文件夹'}"${deleteConfirm.name}"？`
                    : ''}
                onConfirm={handleConfirmDelete}
                onCancel={() => setDeleteConfirm(null)}
            />

            <Toast
                isOpen={!!toast}
                message={toast?.message || ''}
                type={toast?.type || 'info'}
                onClose={() => setToast(null)}
            />
        </div>
    );
}
