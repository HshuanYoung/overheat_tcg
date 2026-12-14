export const getAuthToken = () => typeof window !== 'undefined' ? localStorage.getItem('token') : null;
export const setAuthToken = (token: string) => typeof window !== 'undefined' ? localStorage.setItem('token', token) : null;
export const removeAuthToken = () => typeof window !== 'undefined' ? localStorage.removeItem('token') : null;

export const getAuthUser = () => {
    if (typeof window === 'undefined') return null;
    const userStr = localStorage.getItem('user');
    return userStr ? JSON.parse(userStr) : null;
};
export const setAuthUser = (user: any) => typeof window !== 'undefined' ? localStorage.setItem('user', JSON.stringify(user)) : null;
export const removeAuthUser = () => typeof window !== 'undefined' ? localStorage.removeItem('user') : null;

export const clearAuthSession = () => {
    removeAuthToken();
    removeAuthUser();
};

// Management pages only use HTTP. Ignore late failures from a replaced login.
export async function webFetch(url: string, init: RequestInit): Promise<Response> {
    const response = await fetch(url, init);
    if (response.status === 401) {
        const token = getAuthToken();
        if (token && new Headers(init.headers).get('Authorization') === 'Bearer ' + token) {
            clearAuthSession();
            window.dispatchEvent(new Event('web-session-expired'));
        }
    }
    return response;
}
